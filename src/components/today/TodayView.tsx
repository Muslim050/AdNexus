'use client'

import { useState, type ReactNode } from 'react'
import Link from 'next/link'
import { Pencil } from 'lucide-react'
import { updateBooking } from '@/app/actions/bookings'
import {
  BookingFields,
  type AdvertiserChoice,
  type ContractChoice,
  type FormatChoice,
  type ManagerChoice,
} from '@/components/calendar/BookingFields'
import { SlotDetails } from '@/components/calendar/SlotDetails'
import { slotText, type CalendarSlot } from '@/components/calendar/types'
import { FormDrawer } from '@/components/forms/CreateDrawer'
import { Kpi } from '@/components/orders/Kpi'
import { Badge } from '@/components/ui/Badge'
import { formatMoment } from '@/lib/dates'
import { deadlineAt } from '@/lib/deadline'
import { VERDICT, checkFact } from '@/lib/facts'
import { solidSum } from '@/lib/forms'
import { MATERIAL_STATE, materialState } from '@/lib/materials'
import type { Role } from '@/lib/roles'
import type { AttentionReason } from '@/lib/today'
import { longDay, shortDay } from '@/lib/week'

type TodaySlot = CalendarSlot & { reasons: AttentionReason[] }

interface Props {
  today: string
  /** Публикации с сегодняшнего дня на несколько дней вперёд. */
  rows: TodaySlot[]
  formats: FormatChoice[]
  managers: ManagerChoice[]
  advertisers: AdvertiserChoice[]
  contracts: ContractChoice[]
  /** Заказы всех клиентов: сколько стоят и сколько зачтено; null — не показываем. */
  money: { total: number; paid: number } | null
  role: Role
  currentUserId: string
}

/** «Главная»: график на сегодня, что требует внимания и деньги директору. */
export function TodayView({
  today,
  rows,
  formats,
  managers,
  advertisers,
  contracts,
  money,
  role,
  currentUserId,
}: Props) {
  // Карточку берём из свежих данных по id: после согласования она обновится.
  const [openedId, setOpenedId] = useState<string | null>(null)
  const opened = rows.find((r) => r.id === openedId) ?? null
  const [editing, setEditing] = useState<{
    open: boolean
    slot: CalendarSlot | null
    round: number
  }>({ open: false, slot: null, round: 0 })

  /** Площадка публикации; у формата без канала — его название. */
  const place = (slot: TodaySlot) =>
    formats.find((f) => f.id === slot.formatId)?.channel || slot.formatName

  const day = rows.filter((r) => r.date === today)
  const attention = rows.filter((r) => r.reasons.length > 0)
  const approved = day.filter(
    (r) => !r.fact && materialState(r.materials) === 'approved',
  ).length
  const released = day.filter((r) => r.fact?.outcome === 'published').length

  return (
    <div className="space-y-5">
      <div className="grid gap-2 sm:grid-cols-2 sm:gap-4 lg:grid-cols-4">
        <Kpi
          label="Размещений сегодня"
          value={String(day.length)}
          note="Все площадки"
        />
        <Kpi
          label="Материал согласован"
          value={String(approved)}
          note="Сегодня, факта ещё нет"
        />
        <Kpi
          label="Требуют внимания"
          value={String(attention.length)}
          note="Сегодня и 3 дня вперёд"
          alert={attention.length > 0}
        />
        <Kpi
          label="Исполнено"
          value={`${released} из ${day.length}`}
          note="Вышли сегодня, факт внесён"
        />
      </div>

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] lg:grid-rows-[auto_1fr]">
        <Panel
          title="График размещений"
          className="lg:row-span-2"
          action={
            <Link
              href={`/calendar?view=day&d=${today}`}
              className="text-[13px] font-semibold text-indigo-600 underline-offset-2 hover:underline focus-ring"
            >
              Календарь
            </Link>
          }
          empty="На сегодня размещений нет."
        >
          {day.map((slot) => (
            <SlotRow
              key={slot.id}
              slot={slot}
              title={`${slot.time} · ${place(slot)}`}
              badges={dayBadges(slot)}
              action="Открыть"
              onOpen={() => setOpenedId(slot.id)}
            >
              {slot.orderNumber && slot.advertiserName
                ? `${slot.advertiserName} · Заказ № ${slot.orderNumber}`
                : slotText(slot)}
            </SlotRow>
          ))}
        </Panel>
        <Panel
          title="Требуют внимания"
          empty="Всё готово: допуск есть, материалы согласованы, факты внесены."
        >
          {attention.map((slot) => (
            <SlotRow
              key={slot.id}
              slot={slot}
              title={`${slot.advertiserName ?? slotText(slot)} · ${place(slot)}`}
              badges={slot.reasons}
              action="Перейти"
              onOpen={() => setOpenedId(slot.id)}
            >
              <span className="block">
                Выход:{' '}
                {slot.date === today
                  ? `сегодня, ${slot.time}`
                  : `${shortDay(slot.date)}, ${slot.time}`}
              </span>
              {/* Вышедшей нужен факт: её дедлайн уже ни на что не влияет. */}
              {!slot.reasons.some(
                (reason) => reason.right === 'facts.write',
              ) && (
                <span className="block">
                  Дедлайн брони: {formatMoment(deadlineAt(slot))}
                </span>
              )}
            </SlotRow>
          ))}
        </Panel>
        {money && <Commerce {...money} />}
      </div>

      {editing.slot && (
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
                role="staff"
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
        onEdit={(slot) =>
          setEditing((e) => ({ open: true, slot, round: e.round + 1 }))
        }
      />
    </div>
  )
}

type RowBadge = Pick<AttentionReason, 'label' | 'tone'>

/** У вышедшей важен итог стыковки, до выхода — материал. */
function dayBadges(slot: TodaySlot): RowBadge[] {
  if (slot.fact) return [VERDICT[checkFact(slot, slot.fact).verdict]]
  const state = materialState(slot.materials)
  // Согласованный виден и рядом с причинами: его считает плитка сверху.
  return state === 'approved' || slot.reasons.length === 0
    ? [MATERIAL_STATE[state], ...slot.reasons]
    : slot.reasons
}

function Panel({
  title,
  action,
  empty,
  className,
  children,
}: {
  title: string
  action?: ReactNode
  empty: string
  className?: string
  children: ReactNode[]
}) {
  return (
    <section className={className}>
      <div className="rounded-xl border border-line bg-surface">
        <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
          <h2 className="font-display text-[16px] font-bold text-ink">
            {title}
          </h2>
          {action}
        </div>
        {children.length > 0 ? (
          <ul className="divide-y divide-line [&>li:last-child>*]:rounded-b-[11px]">
            {children}
          </ul>
        ) : (
          <p className="rounded-b-[11px] bg-hatch px-4 py-10 text-center text-sm text-ink-muted">
            {empty}
          </p>
        )}
      </div>
    </section>
  )
}

/** Деньги по всем заказам — директору и администратору. */
function Commerce({ total, paid }: { total: number; paid: number }) {
  return (
    <section className="rounded-xl border border-line bg-surface">
      <h2 className="border-b border-line px-4 py-3 font-display text-[16px] font-bold text-ink">
        Коммерческие показатели
      </h2>
      <dl className="divide-y divide-line px-4 tnum">
        <div className="py-3">
          <dt className="text-xs text-ink-muted">Подтверждённые заказы</dt>
          <dd className="mt-0.5 font-display text-[22px] font-bold text-ink">
            {solidSum(total)}
          </dd>
        </div>
        <div className="py-3">
          <dt className="text-xs text-ink-muted">Поступления по заказам</dt>
          <dd className="mt-0.5 font-semibold text-ink">{solidSum(paid)}</dd>
        </div>
      </dl>
      <p className="border-t border-line px-4 py-2.5 text-xs text-ink-muted">
        За всё время. Одиночные брони и аванс — в «Финансах».
      </p>
    </section>
  )
}

function SlotRow({
  slot,
  title,
  badges,
  action,
  children,
  onOpen,
}: {
  slot: TodaySlot
  title: string
  badges: RowBadge[]
  /** Надпись на кнопке: нажимается вся строка. */
  action: string
  /** Строки под названием. */
  children: ReactNode
  onOpen: () => void
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="group flex w-full items-center gap-x-4 px-4 py-3 text-left transition-colors hover:bg-indigo-50/60 focus-ring"
      >
        <span
          aria-hidden="true"
          className="h-9 w-1 shrink-0 rounded-full"
          style={{ background: slot.color }}
        />
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-2">
          <span className="min-w-0 flex-1 basis-40">
            <span className="block text-sm font-semibold text-ink tnum [overflow-wrap:anywhere]">
              {title}
            </span>
            <span className="block text-xs text-ink-muted tnum [overflow-wrap:anywhere]">
              {children}
            </span>
          </span>
          <span className="flex flex-wrap gap-1.5">
            {badges.map((b) => (
              <Badge key={b.label} tone={b.tone}>
                {b.label}
              </Badge>
            ))}
          </span>
        </span>
        <span className="inline-flex h-9 shrink-0 items-center rounded-md border border-input bg-surface px-3 text-[12.5px] font-semibold text-ink group-hover:border-ink">
          {action}
        </span>
      </button>
    </li>
  )
}
