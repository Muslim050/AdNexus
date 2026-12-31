'use client'

import { useState } from 'react'
import Link from 'next/link'
import {
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  PanelRight,
  Pencil,
  Plus,
} from 'lucide-react'
import { createBooking, updateBooking } from '@/app/actions/bookings'
import { FormDrawer } from '@/components/forms/CreateDrawer'
import { Button } from '@/components/ui/Button'
import { cn } from '@/lib/cn'
import type { BannerPlace } from '@/lib/data/banners'
import type { CalendarBlock } from '@/lib/data/channels'
import { formatPeriod } from '@/lib/dates'
import { isSingleSlot } from '@/lib/formats'
import { can, isBooker, type Role } from '@/lib/roles'
import { useSessionUser } from '@/components/session/SessionProvider'
import { nextHalfHour } from '@/lib/useNow'
import { useStoredFlag } from '@/lib/useStoredFlag'
import {
  addDays,
  addMonths,
  humanDate,
  longDay,
  monthTitle,
  monthWeeks,
  weekDays,
  weekTitle,
} from '@/lib/week'
import {
  BookingFields,
  type AdvertiserChoice,
  type ContractChoice,
  type FormatChoice,
  type ManagerChoice,
} from './BookingFields'
import { FormatLegend, StatusLegend } from './FormatLegend'
import { GroupedDays } from './GroupedDays'
import { MiniMonth } from './MiniMonth'
import { MonthGrid } from './MonthGrid'
import { SlotDetails } from './SlotDetails'
import { SlotsView, type SlotsBoard } from './SlotsView'
import { TimeGrid } from './TimeGrid'
import {
  CALENDAR_VIEWS,
  bannersHref,
  type CalendarSlot,
  type CalendarView as View,
  type ListPeriod,
} from './types'
import { useCalendarHref } from './useCalendarHref'
import { UpcomingPanel } from './UpcomingPanel'
import { VolumeTable } from './VolumeTable'

/** Подписи режима: кнопка, стрелки и сдвиг на соседний период. */
const VIEW: Record<
  View,
  {
    label: string
    prev: string
    next: string
    shift: (day: string, by: 1 | -1) => string
  }
> = {
  slots: {
    label: 'Слоты',
    prev: 'Предыдущая неделя',
    next: 'Следующая неделя',
    shift: (day, by) => addDays(day, by * 7),
  },
  month: {
    label: 'Месяц',
    prev: 'Предыдущий месяц',
    next: 'Следующий месяц',
    shift: addMonths,
  },
  week: {
    label: 'Неделя',
    prev: 'Предыдущая неделя',
    next: 'Следующая неделя',
    shift: (day, by) => addDays(day, by * 7),
  },
  day: {
    label: 'День',
    prev: 'Предыдущий день',
    next: 'Следующий день',
    shift: addDays,
  },
}

interface Props {
  view: View
  /** Площадка и её правила для «Слотов»; в других видах — null. */
  board: SlotsBoard | null
  /** Баннеры месяца под «Слотами»; null — не показываем. */
  volume: BannerPlace[] | null
  /** Выбранный день: в «Неделе» и «Месяце» — любой их день. */
  anchor: string
  weekStart: string
  today: string
  slots: CalendarSlot[]
  /** Дни на экране, на которые каналы закрыты. */
  blocks: CalendarBlock[]
  /** Список справа: его период и публикации. */
  period: ListPeriod
  listed: CalendarSlot[]
  /** Есть ли что догрузить в ленту до и после. */
  moreBefore: boolean
  moreAfter: boolean
  formats: FormatChoice[]
  managers: ManagerChoice[]
  advertisers: AdvertiserChoice[]
  contracts: ContractChoice[]
  role: Role
  currentUserId: string
}

export function CalendarView({
  view,
  board,
  volume,
  anchor,
  weekStart,
  today,
  slots,
  blocks,
  period,
  listed,
  moreBefore,
  moreAfter,
  formats,
  managers,
  advertisers,
  contracts,
  role,
  currentUserId,
}: Props) {
  // Бронируют сотрудник и сам бренд; viewer и агентство только смотрят.
  const user = useSessionUser()
  const canBook = !!user && isBooker(user)
  // Брендов у агентства несколько — ему их подписываем.
  const ownBrand = role === 'advertiser' && !user?.isAgency
  const formRole = role === 'advertiser' ? 'advertiser' : 'staff'
  // У месяца — его собственные дни, без хвостов соседних в сетке.
  const days = {
    slots: () => [anchor],
    day: () => [anchor],
    week: () => weekDays(weekStart),
    month: () =>
      monthWeeks(anchor)
        .flat()
        .filter((day) => day.slice(0, 7) === anchor.slice(0, 7)),
  }[view]()
  const title = {
    slots: weekTitle(weekStart),
    day: humanDate(anchor),
    week: weekTitle(weekStart),
    month: monthTitle(anchor),
  }[view]
  const calendarHref = useCalendarHref()
  const [hidden, setHidden] = useState<string[]>([])
  const [create, setCreate] = useState({
    open: false,
    date: today,
    time: '10:00',
    formatId: '',
    round: 0,
  })
  // Открытую бронь берём из свежих данных по id: после выплаты или смены
  // статуса сервер присылает обновлённые слоты, и карточка обновляется сама.
  const [openedId, setOpenedId] = useState<string | null>(null)
  const opened = [...slots, ...listed].find((s) => s.id === openedId) ?? null
  const [panelHidden, setPanelHidden] = useStoredFlag('calendar-panel-hidden')
  const [grouped, setGrouped] = useStoredFlag('calendar-grouped')
  const [editing, setEditing] = useState<{
    open: boolean
    slot: CalendarSlot | null
    round: number
  }>({ open: false, slot: null, round: 0 })
  const startEdit = (slot: CalendarSlot) =>
    setEditing((e) => ({ open: true, slot, round: e.round + 1 }))

  const canCreate =
    canBook &&
    formats.some((f) => f.isActive && isSingleSlot(f)) &&
    // Без договора бронировать не по чему.
    contracts.length > 0
  const createHint =
    contracts.length === 0
      ? `Для брони нужен договор${role === 'advertiser' ? ' — обратитесь к менеджеру' : ''}`
      : 'Сначала добавьте формат в «Каталоге»'
  const book = (date: string, time: string, formatId = '') =>
    setCreate((c) => ({
      open: true,
      date,
      time,
      formatId,
      round: c.round + 1,
    }))
  // Кнопка «Забронировать»: ближайшие полчаса; день — сегодня, если он на
  // экране, иначе первый показанный, но не в прошлом.
  const bookDefault = () => {
    const next = nextHalfHour()
    const day =
      days.includes(next.date) || days[0] < next.date ? next.date : days[0]
    book(day, next.time, board?.chosen?.format.id)
  }

  const visible = slots.filter((s) => !hidden.includes(s.formatId))
  const toggle = (ids: string[], shown: boolean) =>
    setHidden((h) => [
      ...h.filter((x) => !ids.includes(x)),
      ...(shown ? [] : ids),
    ])

  return (
    <div
      className={cn(
        board
          ? 'space-y-5 wide:pb-5'
          : 'grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[220px_minmax(0,1fr)] lg:grid-rows-[auto_1fr] wide:min-h-0 wide:flex-1 wide:grid-rows-[minmax(0,1fr)]',
        !board && !panelHidden && 'wide:grid-cols-[220px_minmax(0,1fr)_264px]',
      )}
    >
      {/* До трёх колонок фильтры тянутся рядом и с сеткой, и со списком под ней.
          -m-1 p-1 — чтобы прокрутка не обрезала рамку фокуса. */}
      {!board && (
        <aside className="hidden space-y-7 lg:row-span-2 lg:block wide:row-span-1 wide:-m-1 wide:overflow-y-auto wide:p-1">
          {canBook && (
            <Button
              onClick={bookDefault}
              disabled={!canCreate}
              title={!canCreate ? createHint : undefined}
              className="w-full justify-start"
            >
              <Plus size={17} />
              Забронировать слот
            </Button>
          )}
          <MiniMonth
            key={`${view}-${anchor}`}
            view={view}
            anchor={anchor}
            from={days[0]}
            to={days[days.length - 1]}
            today={today}
          />
          <FormatLegend formats={formats} hidden={hidden} onToggle={toggle} />
          <StatusLegend />
        </aside>
      )}

      <section
        className={cn(
          'min-w-0 rounded-xl border border-line bg-surface',
          !board && 'wide:flex wide:min-h-0 wide:flex-col',
        )}
      >
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-3 sm:px-4">
          <Link
            href={calendarHref(view)}
            className="flex h-9 items-center rounded-md border border-input px-3 sm:px-4 text-[13px] font-semibold text-ink transition-colors hover:border-ink focus-ring"
          >
            Сегодня
          </Link>
          <div className="flex">
            <Link
              href={calendarHref(view, VIEW[view].shift(anchor, -1))}
              aria-label={VIEW[view].prev}
              className="flex h-9 w-9 items-center justify-center text-ink-soft hover:bg-ink/6 hover:text-ink focus-ring"
            >
              <ChevronLeft size={18} />
            </Link>
            <Link
              href={calendarHref(view, VIEW[view].shift(anchor, 1))}
              aria-label={VIEW[view].next}
              className="flex h-9 w-9 items-center justify-center text-ink-soft hover:bg-ink/6 hover:text-ink focus-ring"
            >
              <ChevronRight size={18} />
            </Link>
          </div>
          <h2 className="min-w-0 font-display text-[16px] font-bold text-ink sm:text-xl">
            {title}
          </h2>

          {/* На телефоне — второй строкой во всю ширину: режим, группы, бронь. */}
          <div className="flex w-full items-center gap-2 flex-wrap sm:ml-auto sm:w-auto">
            {!board && (
              <span className="eyebrow hidden text-ink-muted 2xl:block">
                {visible.length} {plural(visible.length)}
              </span>
            )}
            {(view === 'week' || view === 'day') && (
              <label
                title="Слоты дня — по форматам, без шкалы времени"
                className="flex h-9 cursor-pointer items-center gap-2 text-[13px] sm:px-1.5 font-semibold text-ink-soft transition-colors hover:text-ink"
              >
                <input
                  type="checkbox"
                  checked={grouped}
                  onChange={(e) => setGrouped(e.target.checked)}
                  className="peer sr-only"
                />
                <span
                  aria-hidden="true"
                  className={cn(
                    'flex h-[18px] w-[18px] shrink-0 rounded-sm items-center justify-center border-2 peer-focus-visible:ring-2 peer-focus-visible:ring-indigo-500 peer-focus-visible:ring-offset-1',
                    grouped
                      ? 'border-indigo-500 bg-indigo-500 text-white'
                      : 'border-ink/30',
                  )}
                >
                  {grouped && <Check size={13} strokeWidth={3} />}
                </span>
                Группировать
              </label>
            )}
            {/* Режим: слоты, месяц, неделя или день. */}
            <div
              className="flex rounded-md *:first:rounded-l-[7px] *:last:rounded-r-[7px] border border-input"
              role="group"
              aria-label="Режим"
            >
              {CALENDAR_VIEWS.map((v) => (
                <Link
                  key={v}
                  href={calendarHref(v, anchor)}
                  aria-current={view === v ? 'page' : undefined}
                  className={cn(
                    'flex h-[34px] items-center px-2.5 text-[13px] sm:px-3.5 font-semibold transition-colors focus-ring',
                    view === v
                      ? 'bg-indigo-50 text-indigo-500'
                      : 'text-ink-soft hover:bg-ink/6 hover:text-ink',
                  )}
                >
                  {VIEW[v].label}
                </Link>
              ))}
            </div>
            {can(user, 'banners.read') && (
              <Link
                href={bannersHref(anchor)}
                className="flex h-9 items-center rounded-md border border-input px-2.5 text-[13px] font-semibold text-ink-soft transition-colors hover:border-ink hover:text-ink focus-ring sm:px-3.5"
              >
                Баннеры
              </Link>
            )}
            {panelHidden && !board && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setPanelHidden(false)}
              >
                <PanelRight size={15} />
                Список
              </Button>
            )}
            {/* В «Слотах» сотрудник оформляет заказ — кнопка в заголовке. */}
            {canBook && !(board && can(user, 'orders.write')) && (
              <Button
                size="sm"
                onClick={bookDefault}
                disabled={!canCreate}
                aria-label="Забронировать слот"
                className={cn(
                  'ml-auto max-sm:w-9 max-sm:px-0',
                  !board && 'lg:hidden',
                )}
              >
                <Plus size={15} />
                <span className="max-sm:hidden">Слот</span>
              </Button>
            )}
          </div>
        </div>

        {blocks.length > 0 && (
          <ul className="border-b border-line bg-hatch px-4 py-2 text-[13px] text-ink-soft [overflow-wrap:anywhere]">
            {blocks.map((b) => (
              <li key={b.id} className="tnum">
                <span className="font-semibold text-ink">
                  Недоступно: {b.channel}
                </span>
                , {formatPeriod(b.startDate, b.endDate)}
                {b.reason && ` · ${b.reason}`}
              </li>
            ))}
          </ul>
        )}

        {board ? (
          <SlotsView
            board={board}
            day={anchor}
            weekStart={weekStart}
            today={today}
            slots={slots}
            ownBrand={ownBrand}
            canCreate={canCreate}
            createHint={createHint}
            onBook={book}
            onOpen={(s) => setOpenedId(s.id)}
          />
        ) : view === 'month' ? (
          <MonthGrid
            anchor={anchor}
            today={today}
            slots={visible}
            ownBrand={ownBrand}
            onOpen={(s) => setOpenedId(s.id)}
          />
        ) : grouped ? (
          <GroupedDays
            days={days}
            today={today}
            slots={visible}
            formats={formats}
            ownBrand={ownBrand}
            canCreate={canCreate}
            onBook={(date, formatId) =>
              book(date, nextHalfHour().time, formatId)
            }
            onOpen={(s) => setOpenedId(s.id)}
          />
        ) : (
          <TimeGrid
            days={days}
            today={today}
            slots={visible}
            ownBrand={ownBrand}
            canCreate={canCreate}
            onBook={book}
            onOpen={(s) => setOpenedId(s.id)}
          />
        )}

        {formats.length === 0 && can(user, 'catalog.read') && (
          <p className="border-t border-line bg-hatch px-4 py-3 text-sm text-ink-muted">
            Форматов публикаций пока нет — добавьте их в разделе{' '}
            <Link
              href="/directory"
              className="font-semibold text-indigo-600 underline-offset-2 hover:underline"
            >
              «Каталог»
            </Link>
            , затем бронируйте слоты.
          </p>
        )}
      </section>

      {volume && <VolumeTable places={volume} day={anchor} />}

      {!board && !panelHidden && (
        <div className="relative min-w-0 lg:col-start-2 wide:col-start-auto">
          <UpcomingPanel
            today={today}
            period={period}
            moreBefore={moreBefore}
            moreAfter={moreAfter}
            slots={listed.filter((s) => !hidden.includes(s.formatId))}
            onOpen={(s) => setOpenedId(s.id)}
            onHide={() => setPanelHidden(true)}
            onBook={canBook ? bookDefault : undefined}
            canCreate={canCreate}
            createHint={createHint}
          />
        </div>
      )}

      {!board && (
        <div className="lg:hidden">
          <FormatLegend formats={formats} hidden={hidden} onToggle={toggle} />
        </div>
      )}

      {canBook && (
        <FormDrawer
          open={create.open}
          onClose={() => setCreate((c) => ({ ...c, open: false }))}
          round={create.round}
          title={role === 'advertiser' ? 'Заявка на слот' : 'Бронь слота'}
          description={longDay(create.date)}
          icon={CalendarDays}
          action={createBooking}
          submitLabel={
            role === 'advertiser' ? 'Отправить заявку' : 'Забронировать'
          }
        >
          {(state) => (
            <BookingFields
              role={formRole}
              state={state}
              date={create.date}
              time={create.time}
              presetFormatId={create.formatId}
              formats={formats}
              managers={managers}
              advertisers={advertisers}
              contracts={contracts}
              currentUserId={currentUserId}
            />
          )}
        </FormDrawer>
      )}

      {canBook && editing.slot && (
        <FormDrawer
          open={editing.open}
          onClose={() => setEditing((e) => ({ ...e, open: false }))}
          round={editing.round}
          title="Изменить бронь"
          description={`${editing.slot.formatName} · ${longDay(editing.slot.date)}`}
          icon={Pencil}
          action={updateBooking}
          submitLabel="Сохранить"
        >
          {(state) =>
            editing.slot && (
              <BookingFields
                role={formRole}
                initial={editing.slot}
                state={state}
                date={editing.slot.date}
                time={editing.slot.time}
                formats={formats}
                managers={managers}
                advertisers={advertisers}
                contracts={contracts}
                currentUserId={currentUserId}
              />
            )
          }
        </FormDrawer>
      )}

      <SlotDetails
        slot={opened}
        role={role}
        onClose={() => setOpenedId(null)}
        onEdit={startEdit}
      />
    </div>
  )
}

function plural(n: number) {
  const mod10 = n % 10
  const mod100 = n % 100
  if (mod10 === 1 && mod100 !== 11) return 'слот'
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'слота'
  return 'слотов'
}
