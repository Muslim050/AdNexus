'use client'

import { useState, type ReactNode } from 'react'
import Link from 'next/link'
import {
  CalendarDays,
  CircleAlert,
  FileCheck2,
  Pencil,
  Send,
} from 'lucide-react'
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
import { VERDICT, checkFact } from '@/lib/facts'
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
  role: Role
  currentUserId: string
}

/** «Главная»: публикации на сегодня и список того, что требует внимания. */
export function TodayView({
  today,
  rows,
  formats,
  managers,
  advertisers,
  contracts,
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

  const day = rows.filter((r) => r.date === today)
  const attention = rows.filter((r) => r.reasons.length > 0)
  const approved = day.filter(
    (r) => materialState(r.materials) === 'approved',
  ).length
  const released = day.filter((r) => r.fact?.outcome === 'published').length

  return (
    <div className="space-y-5">
      <div className="grid gap-2 sm:grid-cols-2 sm:gap-4 xl:grid-cols-4">
        <Kpi
          icon={CalendarDays}
          label="Публикаций сегодня"
          value={String(day.length)}
          note={longDay(today)}
        />
        <Kpi
          icon={FileCheck2}
          label="Материал согласован"
          value={`${approved} из ${day.length}`}
          note="Среди сегодняшних"
        />
        <Kpi
          icon={CircleAlert}
          label="Требуют внимания"
          value={String(attention.length)}
          note="Сегодня и 3 дня вперёд"
          alert={attention.length > 0}
        />
        <Kpi
          icon={Send}
          label="Вышли"
          value={`${released} из ${day.length}`}
          note="Факт внесён"
        />
      </div>

      {/* Сначала то, что ждёт действия; на широком экране оно справа. */}
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <Panel
          title="Требуют внимания"
          empty="Всё готово: допуск есть, материалы согласованы, факты внесены."
        >
          {attention.map((slot) => (
            <SlotRow
              key={slot.id}
              slot={slot}
              when={
                slot.date === today
                  ? `Сегодня, ${slot.time}`
                  : `${shortDay(slot.date)}, ${slot.time}`
              }
              stacked
              badges={slot.reasons}
              onOpen={() => setOpenedId(slot.id)}
            />
          ))}
        </Panel>
        <Panel
          title="Публикации на сегодня"
          className="lg:order-first"
          action={
            <Link
              href={`/calendar?view=day&d=${today}`}
              className="text-[13px] font-semibold text-indigo-600 underline-offset-2 hover:underline focus-ring"
            >
              Календарь
            </Link>
          }
          empty="На сегодня публикаций нет."
        >
          {day.map((slot) => (
            <SlotRow
              key={slot.id}
              slot={slot}
              when={slot.time}
              badges={dayBadges(slot)}
              onOpen={() => setOpenedId(slot.id)}
            />
          ))}
        </Panel>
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
  return slot.reasons.length > 0
    ? slot.reasons
    : [MATERIAL_STATE[materialState(slot.materials)]]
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

function SlotRow({
  slot,
  when,
  badges,
  stacked = false,
  onOpen,
}: {
  slot: TodaySlot
  when: string
  badges: RowBadge[]
  /** Дата над названием — в узкой колонке. */
  stacked?: boolean
  onOpen: () => void
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="flex w-full flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-left transition-colors hover:bg-indigo-50/60 focus-ring"
      >
        <span
          aria-hidden="true"
          className="h-9 w-1 shrink-0"
          style={{ background: slot.color }}
        />
        {!stacked && (
          <span className="shrink-0 font-display text-[17px] font-bold text-ink tnum">
            {when}
          </span>
        )}
        <span className="min-w-0 flex-1">
          {stacked && (
            <span className="block text-xs text-ink-muted tnum">{when}</span>
          )}
          <span className="block text-sm font-semibold text-ink [overflow-wrap:anywhere]">
            {slotText(slot)}
          </span>
          <span className="block text-xs text-ink-muted">
            {slot.formatName}
          </span>
        </span>
        <span className="flex flex-wrap gap-1.5 max-sm:basis-full max-sm:pl-5">
          {badges.map((b) => (
            <Badge key={b.label} tone={b.tone}>
              {b.label}
            </Badge>
          ))}
        </span>
      </button>
    </li>
  )
}
