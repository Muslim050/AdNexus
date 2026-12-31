'use client'

import { useState, type CSSProperties } from 'react'
import Link from 'next/link'
import {
  ChevronLeft,
  ChevronRight,
  PanelsTopLeft,
  TriangleAlert,
} from 'lucide-react'
import { BannerFact, FactLine } from '@/components/banners/BannerFact'
import { linkButton } from '@/components/errors/ErrorScreen'
import { Badge } from '@/components/ui/Badge'
import { Block, Item } from '@/components/ui/DetailBlock'
import { EmptyState } from '@/components/ui/EmptyState'
import { Modal } from '@/components/ui/Modal'
import {
  BANNER_UNIT,
  bannerResult,
  monthNotes,
  needsLook,
  periodsText,
  poolName,
  resultText,
  showText,
  showsText,
  toBars,
} from '@/lib/banners'
import { cn } from '@/lib/cn'
import type { BannerPlace, BannerSale } from '@/lib/data/banners'
import { addMonths, dayOfMonth, dayOfWeek, monthTitle } from '@/lib/week'
import { BANNERS_VIEW } from './types'
import { useCalendarHref } from './useCalendarHref'

const vars = (values: Record<string, number>) => values as CSSProperties
/** Название целиком: полоска его уже обрезала, больше прочитать негде. */
const whole = (name: string) => (
  <span className="block whitespace-normal [overflow-wrap:anywhere]">
    {name}
  </span>
)
const step =
  'flex h-9 w-9 items-center justify-center text-ink-soft hover:bg-ink/6 hover:text-ink focus-ring'

/**
 * Занятость мест за месяц: на широком экране — шкала по дням, на узком — та же
 * разметка списком. Смотрят сотрудники, сумм здесь нет ни у кого.
 */
export function BannerCalendar({
  anchor,
  today,
  days,
  places,
  canSetUp,
}: {
  anchor: string
  today: string
  /** Дни месяца по порядку. */
  days: string[]
  places: BannerPlace[]
  /** Заводит места и ёмкость. */
  canSetUp: boolean
}) {
  const calendarHref = useCalendarHref()
  // Открытую продажу берём из свежих данных по id: факт обновит карточку сам.
  const [openedId, setOpenedId] = useState<string | null>(null)
  const place = places.find((p) => p.booked.some((s) => s.id === openedId))
  const opened = place?.booked.find((s) => s.id === openedId)
  // Пока карточка закрывается, в ней остаётся последнее содержимое.
  const [last, setLast] = useState<{ place: BannerPlace; sale: BannerSale }>()
  if (place && opened && last?.sale !== opened) {
    setLast({ place, sale: opened })
  }
  const marked = places.some((p) => p.booked.some((s) => isMarked(s, today)))

  return (
    <section className="min-w-0 rounded-xl border border-line bg-surface">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-3 sm:px-4">
        <Link
          href={calendarHref(BANNERS_VIEW, today)}
          className="flex h-9 items-center rounded-md border border-input px-3 text-[13px] font-semibold text-ink transition-colors hover:border-ink focus-ring sm:px-4"
        >
          Сегодня
        </Link>
        <div className="flex">
          <Link
            href={calendarHref(BANNERS_VIEW, addMonths(anchor, -1))}
            aria-label="Предыдущий месяц"
            className={step}
          >
            <ChevronLeft size={18} />
          </Link>
          <Link
            href={calendarHref(BANNERS_VIEW, addMonths(anchor, 1))}
            aria-label="Следующий месяц"
            className={step}
          >
            <ChevronRight size={18} />
          </Link>
        </div>
        <h2 className="min-w-0 font-display text-[16px] font-bold text-ink sm:text-xl">
          Баннеры, {monthTitle(anchor).toLowerCase()}
        </h2>
        <Link
          href={calendarHref('month', anchor)}
          className="flex h-9 items-center rounded-md border border-input px-3 text-[13px] font-semibold text-ink transition-colors hover:border-ink focus-ring sm:ml-auto sm:px-4"
        >
          К публикациям
        </Link>
      </div>

      {places.length === 0 ? (
        <EmptyState
          icon={PanelsTopLeft}
          title="Действующих мест для баннеров нет"
          description="Места и их ёмкость заводит директор или администратор в «Каталоге»."
          action={
            canSetUp && (
              <Link href="/directory/banners" className={linkButton(true)}>
                Открыть места
              </Link>
            )
          }
        />
      ) : (
        <>
          <div
            aria-hidden="true"
            className="hidden border-b border-line bg-paper/70 lg:grid lg:grid-cols-[240px_minmax(0,1fr)]"
          >
            <span className="eyebrow border-r border-line px-4 py-2 text-ink-muted">
              Место
            </span>
            <div
              className="grid [grid-template-columns:repeat(var(--days),minmax(0,1fr))]"
              style={vars({ '--days': days.length })}
            >
              {days.map((day) => (
                <span
                  key={day}
                  className={cn(
                    'py-2 text-center text-[11px] tnum',
                    day === today
                      ? 'rounded-md bg-indigo-500 font-bold text-white'
                      : dayOfWeek(day) > 4
                        ? 'text-danger'
                        : 'text-ink-soft',
                  )}
                >
                  {dayOfMonth(day)}
                </span>
              ))}
            </div>
          </div>
          <ul className="divide-y divide-line">
            {places.map((p) => (
              <PlaceRow
                key={p.id}
                place={p}
                days={days}
                today={today}
                onOpen={setOpenedId}
              />
            ))}
          </ul>
          {marked && (
            <p className="hidden items-center gap-1.5 border-t border-line px-4 py-3 text-xs text-ink-muted lg:flex">
              <TriangleAlert
                size={13}
                className="shrink-0 text-warning"
                aria-hidden="true"
              />
              Показ закончился, а итогового числа нет или оно меньше плана
            </p>
          )}
        </>
      )}

      <BannerDetails
        open={!!opened}
        shown={last}
        today={today}
        onClose={() => setOpenedId(null)}
      />
    </section>
  )
}

const resultOf = (sale: BannerSale, today: string) =>
  bannerResult(sale, sale.facts[0] ?? null, today)
const isMarked = (sale: BannerSale, today: string) =>
  needsLook(resultOf(sale, today))
const planOf = (sale: BannerSale) =>
  showsText(sale.units * BANNER_UNIT, sale.measure)

/** Всё о продаже одной строкой: на шкале помещается только клиент. */
const saleTitle = (sale: BannerSale, today: string) =>
  [
    sale.client,
    sale.campaign,
    sale.product,
    showText(sale.startDate, sale.endDate),
    `план ${planOf(sale)}`,
    resultText(resultOf(sale, today), sale.facts[0]?.measuredOn),
  ]
    .filter(Boolean)
    .join(' · ')

function PlaceRow({
  place,
  days,
  today,
  onOpen,
}: {
  place: BannerPlace
  days: string[]
  today: string
  onOpen: (id: string) => void
}) {
  const [from, to] = [days[0], days[days.length - 1]]
  const notes = monthNotes(place, from, to)
  const bars = toBars(place.booked, from, to)
  return (
    <li className="lg:grid lg:grid-cols-[240px_minmax(0,1fr)]">
      <div className="space-y-1 px-4 py-3 text-[13px] text-ink-soft tnum lg:border-r lg:border-line">
        <h3 className="text-sm font-semibold text-ink [overflow-wrap:anywhere]">
          {poolName(place)}
        </h3>
        {!place.isActive && <Badge tone="muted">Отключено</Badge>}
        <p>{notes.total}</p>
        {notes.over && (
          <p className="font-semibold text-warning">{notes.over}</p>
        )}
        {notes.free && <p className="font-semibold text-ink">{notes.free}</p>}
        {notes.missing && <p>{notes.missing}</p>}
        {notes.uncovered.length > 0 && (
          <p className="font-semibold text-warning">
            Проданы дни без ёмкости: {periodsText(notes.uncovered)}
          </p>
        )}
      </div>
      {bars.length === 0 ? (
        <p className="px-4 pb-3 text-[13px] text-ink-muted lg:self-center lg:py-3">
          В этом месяце показов нет
        </p>
      ) : (
        <ul
          style={vars({ '--days': days.length })}
          className="space-y-2 px-4 pb-4 lg:grid lg:auto-rows-min lg:gap-y-1 lg:space-y-0 lg:bg-[linear-gradient(to_right,var(--color-line)_1px,transparent_1px)] lg:bg-[length:calc(100%/var(--days))_100%] lg:px-0 lg:py-2 lg:[grid-template-columns:repeat(var(--days),minmax(0,1fr))]"
        >
          {bars.map((sale) => (
            <li
              key={sale.id}
              style={vars({
                '--from': sale.from,
                '--to': sale.to,
                '--lane': sale.lane,
              })}
              className="min-w-0 lg:px-px lg:[grid-column:var(--from)/var(--to)] lg:[grid-row:var(--lane)]"
            >
              <button
                type="button"
                title={saleTitle(sale, today)}
                aria-label={saleTitle(sale, today)}
                onClick={(e) => {
                  // Safari кнопку по клику не выделяет, а закрытая карточка
                  // возвращает фокус туда, где он был.
                  e.currentTarget.focus()
                  onOpen(sale.id)
                }}
                className="flex w-full min-w-0 items-start gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-left text-[13px] text-ink transition-colors hover:border-indigo-500 focus-ring lg:items-center lg:px-1.5 lg:py-1 lg:text-xs"
              >
                {isMarked(sale, today) && (
                  <TriangleAlert
                    size={13}
                    className="mt-0.5 shrink-0 text-warning lg:mt-0"
                    aria-hidden="true"
                  />
                )}
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold [overflow-wrap:anywhere] lg:truncate">
                    {[sale.client, sale.campaign].filter(Boolean).join(' · ')}
                  </span>
                  <span className="block text-xs text-ink-soft tnum lg:hidden">
                    {sale.product}, {showText(sale.startDate, sale.endDate)},{' '}
                    {planOf(sale)}
                  </span>
                  <FactLine
                    banner={sale}
                    today={today}
                    className="block text-xs lg:hidden"
                  />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}

function BannerDetails({
  open,
  shown,
  today,
  onClose,
}: {
  open: boolean
  shown: { place: BannerPlace; sale: BannerSale } | undefined
  today: string
  onClose: () => void
}) {
  const period = shown ? periodsText([shown.sale]) : ''
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="sm"
      wide
      title={shown ? poolName(shown.place) : ''}
      description={period}
    >
      {shown && (
        <div className="space-y-4">
          <Block title="Баннер">
            <Item label="Рекламодатель" value={whole(shown.sale.client)} />
            <Item
              label="Рекламная кампания"
              value={whole(shown.sale.campaign || '—')}
            />
            <Item label="Продукт" value={whole(shown.sale.product)} />
            <Item label="Период" value={period} />
            <Item label="План" value={planOf(shown.sale)} />
            <Item
              label="Занято ёмкости"
              value={showsText(shown.sale.load, 'cpm')}
            />
            {shown.sale.order && (
              <Item
                label="Заказ"
                value={
                  <Link
                    href={`/orders/plans/${shown.sale.order.id}`}
                    className="text-indigo-600 underline-offset-2 hover:underline focus-ring"
                  >
                    № {shown.sale.order.number}
                  </Link>
                }
                wide
              />
            )}
          </Block>
          <Block title="Факт" plain>
            <BannerFact
              key={shown.sale.id}
              banner={shown.sale}
              today={today}
              canEdit={shown.sale.canFact}
            />
          </Block>
        </div>
      )}
    </Modal>
  )
}
