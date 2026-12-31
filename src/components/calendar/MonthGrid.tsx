'use client'

import Link from 'next/link'
import { cn } from '@/lib/cn'
import { useNow } from '@/lib/useNow'
import {
  WEEKDAYS,
  dayOfMonth,
  dayOfWeek,
  longDay,
  monthIndex,
  monthWeeks,
} from '@/lib/week'
import { SlotChip } from './SlotChip'
import type { CalendarSlot } from './types'
import { useCalendarHref } from './useCalendarHref'

/** Сколько публикаций помещается в день, остальные — «ещё N». */
const SHOWN = 3

/**
 * Месяц: в дне первые публикации по времени, число открывает день. На
 * телефоне подписи не помещаются — остаётся число публикаций.
 */
export function MonthGrid({
  anchor,
  today,
  slots,
  ownBrand,
  onOpen,
}: {
  anchor: string
  today: string
  slots: CalendarSlot[]
  /** Рекламодатель видит только свои слоты — бренд в подписи лишний. */
  ownBrand: boolean
  onOpen: (slot: CalendarSlot) => void
}) {
  const now = useNow()
  const calendarHref = useCalendarHref()

  return (
    <div className="wide:flex wide:min-h-0 wide:flex-1 wide:flex-col wide:overflow-y-auto">
      <div className="sticky top-[60px] z-20 side:top-[68px] wide:top-0 grid grid-cols-7 border-b border-line bg-surface">
        {WEEKDAYS.map((d) => (
          <span
            key={d}
            className="border-l border-line py-2 text-center font-mono text-[10.5px] font-semibold tracking-wider text-ink-muted first:border-l-0"
          >
            {d}
          </span>
        ))}
      </div>
      <div className="grid flex-1 grid-cols-7">
        {monthWeeks(anchor)
          .flat()
          .map((day) => {
            // Сервер отдаёт их уже по времени.
            const list = slots.filter((s) => s.date === day)
            const rest = list.length - SHOWN
            const isToday = day === today
            return (
              <div
                key={day}
                data-day={day}
                className={cn(
                  'flex min-h-16 min-w-0 flex-col gap-1 border-b border-l border-line p-1 last:rounded-br-[11px] sm:min-h-32 [&:nth-child(7n+1)]:border-l-0',
                  dayOfWeek(day) >= 5 && 'bg-paper/50',
                )}
              >
                <Link
                  href={calendarHref('day', day)}
                  title="Открыть день"
                  aria-label={`${longDay(day)}, публикаций: ${list.length}`}
                  className="flex flex-1 flex-col items-center gap-1 focus-ring sm:flex-none sm:flex-row sm:justify-between"
                >
                  <span
                    className={cn(
                      'flex h-7 min-w-7 rounded-md items-center justify-center text-[13px] font-semibold tnum',
                      isToday
                        ? 'bg-indigo-500 text-white'
                        : monthIndex(day) === monthIndex(anchor)
                          ? 'text-ink hover:bg-ink/6'
                          : 'text-ink-muted hover:bg-ink/6',
                    )}
                  >
                    {dayOfMonth(day)}
                  </span>
                  {list.length > 0 && (
                    <span className="rounded-sm bg-indigo-50 px-1.5 text-[12px] font-bold text-indigo-600 tnum sm:hidden">
                      {list.length}
                    </span>
                  )}
                </Link>
                <div className="hidden space-y-[3px] sm:block">
                  {list.slice(0, SHOWN).map((s) => (
                    <SlotChip
                      key={s.id}
                      slot={s}
                      ownBrand={ownBrand}
                      passed={
                        now != null &&
                        `${s.date} ${s.time}` <= `${now.date} ${now.time}`
                      }
                      onOpen={onOpen}
                    />
                  ))}
                  {rest > 0 && (
                    <Link
                      href={calendarHref('day', day)}
                      aria-label={`Ещё ${rest}: ${longDay(day)}`}
                      className="block px-1.5 py-0.5 text-[12px] font-semibold text-indigo-600 underline-offset-2 hover:underline focus-ring"
                    >
                      ещё {rest}
                    </Link>
                  )}
                </div>
              </div>
            )
          })}
      </div>
    </div>
  )
}
