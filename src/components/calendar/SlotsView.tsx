'use client'

import { useOptimistic, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { CalendarX2 } from 'lucide-react'
import { useSessionUser } from '@/components/session/SessionProvider'
import { Badge, type BadgeTone } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { SelectField } from '@/components/ui/SelectField'
import { tabLook } from '@/components/ui/tabLook'
import { linkButton } from '@/components/errors/ErrorScreen'
import { cn } from '@/lib/cn'
import { formatMoment } from '@/lib/dates'
import { deadlineAt } from '@/lib/deadline'
import { plannedAt } from '@/lib/facts'
import { nameInChannel } from '@/lib/formats'
import { can, isStaffRole } from '@/lib/roles'
import {
  canPick,
  slotState,
  slotTimes,
  type Place,
  type SlotCheck,
  type SlotState,
} from '@/lib/slots'
import { useNow } from '@/lib/useNow'
import {
  WEEKDAYS_MINI,
  dayOfMonth,
  dayOfWeek,
  longDay,
  weekDays,
} from '@/lib/week'
import type { FormatChoice } from './BookingFields'
import { orderHref, slotText, type CalendarSlot } from './types'
import { useCalendarHref } from './useCalendarHref'

export interface SlotsBoard {
  places: Place<FormatChoice>[]
  /** Выбранная площадка; null — площадок нет. */
  chosen: { place: Place<FormatChoice>; format: FormatChoice } | null
  /** Свободное время, которое не проходит правила канала. */
  checks: Record<string, SlotCheck>
  /** Время сервера: по нему рисуем до гидрации. */
  now: string
}

const LOOK: Record<
  SlotState,
  { label: string; tone: BadgeTone; card: string }
> = {
  free: {
    label: 'Свободно',
    tone: 'success',
    card: 'border-dashed bg-surface',
  },
  late: { label: 'Срочная бронь', tone: 'warning', card: 'bg-[#fff9ed]' },
  over: { label: 'Сверх правил', tone: 'warning', card: 'bg-[#fff9ed]' },
  busy: { label: 'Занято', tone: 'muted', card: 'bg-paper' },
  past: { label: 'Время прошло', tone: 'muted', card: 'bg-paper' },
  blocked: { label: 'Недоступно', tone: 'danger', card: 'bg-paper' },
}

/** «Слоты»: свободно ли время на площадке в этот день. */
export function SlotsView({
  board: { places, chosen, checks, now: serverNow },
  day,
  weekStart,
  today,
  slots,
  ownBrand,
  canCreate,
  createHint,
  onBook,
  onOpen,
}: {
  board: SlotsBoard
  day: string
  weekStart: string
  today: string
  /** Брони площадки в этот день. */
  slots: CalendarSlot[]
  ownBrand: boolean
  canCreate: boolean
  createHint: string
  /** Заявка рекламодателя: сотрудник оформляет заказ на его странице. */
  onBook: (date: string, time: string, formatId: string) => void
  onOpen: (slot: CalendarSlot) => void
}) {
  const user = useSessionUser()
  const router = useRouter()
  const calendarHref = useCalendarHref()
  const [pending, startTransition] = useTransition()
  const [asked, show] = useOptimistic({
    day,
    formatId: chosen?.format.id ?? '',
  })
  const clock = useNow()
  const now = clock ? plannedAt(clock.date, clock.time) : new Date(serverNow)
  const staff = !!user && isStaffRole(user.role)
  const canOrder = can(user, 'orders.write')
  const canAsk = !staff && !!user && !user.isAgency

  if (!chosen) {
    return (
      <EmptyState
        icon={CalendarX2}
        title="Площадок пока нет"
        description="Здесь появятся форматы публикаций из «Каталога»."
      />
    )
  }

  const place = places.find((p) =>
    p.formats.some((f) => f.id === asked.formatId),
  )
  const { formats } = place ?? chosen.place
  // День и площадка — вместе: второй выбор, пока открывается первый, его не
  // отменяет.
  const go = (next: { day: string; formatId: string }) =>
    startTransition(() => {
      show(next)
      router.push(calendarHref('slots', next.day, next.formatId), {
        scroll: false,
      })
    })
  const choose = (id: string) => {
    if (id && id !== asked.formatId) go({ ...asked, formatId: id })
  }

  return (
    <div className="space-y-4 p-3 sm:p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Choice label="Площадка">
          <SelectField
            name="place"
            label="Площадка"
            value={formats[0].id}
            onChange={choose}
            options={places.map((p) => ({
              value: p.formats[0].id,
              label: p.label,
            }))}
          />
        </Choice>
        {formats.length > 1 && (
          <Choice label="Формат">
            <SelectField
              name="format"
              label="Формат"
              value={asked.formatId}
              onChange={choose}
              options={formats.map((f) => ({
                value: f.id,
                label: nameInChannel(f),
              }))}
            />
          </Choice>
        )}
      </div>

      <nav
        aria-label="День"
        className="grid grid-cols-7 gap-1 sm:flex sm:flex-wrap sm:gap-1.5"
      >
        {weekDays(weekStart).map((d) => (
          <Link
            key={d}
            href={calendarHref('slots', d, asked.formatId)}
            onNavigate={(e) => {
              e.preventDefault()
              go({ ...asked, day: d })
            }}
            aria-current={d === asked.day ? 'date' : undefined}
            aria-label={`${longDay(d)}${d === today ? ', сегодня' : ''}`}
            className={cn(
              tabLook(d === asked.day),
              'flex-col justify-center gap-0 px-0 py-1 leading-tight tnum sm:flex-row sm:gap-1.5 sm:px-3.5 sm:py-0',
              d === today && d !== asked.day && 'text-indigo-500',
            )}
          >
            <span>{WEEKDAYS_MINI[dayOfWeek(d)]}</span>
            <span>{dayOfMonth(d)}</span>
          </Link>
        ))}
      </nav>

      {/* Пока открывается другой день или площадка, прежние карточки не нажать. */}
      <ul
        inert={pending}
        aria-busy={pending}
        className={cn(
          'grid grid-cols-2 gap-2.5 transition-opacity lg:grid-cols-3',
          pending && 'opacity-50',
        )}
      >
        {slotTimes(slots).map((time) => {
          const taken = slots.find((s) => s.time === time)
          const state = slotState({
            date: day,
            time,
            taken: !!taken,
            check: checks[time],
            now,
          })
          const look = LOOK[state]
          const waiting = state !== 'busy' && state !== 'past'
          return (
            <li
              key={time}
              data-state={state}
              className={cn(
                'flex min-w-0 flex-col items-start gap-1.5 rounded-lg border border-line p-3 text-[13px]',
                look.card,
              )}
            >
              <h3 className="font-display text-[16px] font-bold text-ink tnum">
                {time}
              </h3>
              <Badge tone={look.tone}>{look.label}</Badge>
              {taken && !taken.masked && (
                <p className="max-w-full text-ink [overflow-wrap:anywhere]">
                  {slotText(taken, ownBrand)}
                </p>
              )}
              {waiting && state !== 'blocked' && (
                <p className="text-xs text-ink-muted tnum">
                  Дедлайн {formatMoment(deadlineAt({ date: day, time }))}
                </p>
              )}
              {waiting && checks[time] && (
                <p className="max-w-full text-xs text-ink-soft [overflow-wrap:anywhere]">
                  {checks[time].text}
                </p>
              )}
              {state === 'late' && canAsk && (
                <p className="text-xs text-ink-soft">
                  Срочную бронь оформит менеджер
                </p>
              )}
              <div className="mt-auto w-full pt-1">
                {taken && !taken.masked && (
                  <Button
                    size="sm"
                    variant="secondary"
                    className="w-full"
                    aria-label={`Открыть бронь на ${time}`}
                    onClick={() => onOpen(taken)}
                  >
                    Открыть
                  </Button>
                )}
                {canPick(state, staff) && canOrder && (
                  <Link
                    href={orderHref(chosen.format.id, day, time)}
                    aria-label={`Выбрать ${time}`}
                    className={cn(linkButton(), 'h-9 w-full text-[12.5px]')}
                  >
                    Выбрать
                  </Link>
                )}
                {canPick(state, staff) && canAsk && (
                  <Button
                    size="sm"
                    variant="secondary"
                    className="w-full"
                    aria-label={`Выбрать ${time}`}
                    disabled={!canCreate}
                    title={canCreate ? undefined : createHint}
                    onClick={() => onBook(day, time, chosen.format.id)}
                  >
                    Выбрать
                  </Button>
                )}
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function Choice({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    <div className="min-w-0">
      <p
        aria-hidden="true"
        className="mb-1.5 text-[13px] font-semibold text-ink"
      >
        {label}
      </p>
      {children}
    </div>
  )
}
