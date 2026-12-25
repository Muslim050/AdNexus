import { formatDay, formatMoment } from '@/lib/dates'
import { plannedAt } from '@/lib/facts'
import type { BookingEvent } from './types'

/** Когда бронь ставили, её время уже прошло. */
const inPast = (e: BookingEvent) =>
  plannedAt(e.toDate, e.toTime) <= new Date(e.createdAt)

/** История брони: переносы, поздние и сверх правил канала, новые сверху. */
export function EventsBlock({ events }: { events: BookingEvent[] }) {
  return (
    <ul className="space-y-3">
      {events.map((e) => (
        <li key={e.id} className="space-y-0.5 text-sm">
          <p className="font-semibold text-ink tnum">
            {e.kind === 'moved' && e.fromDate
              ? `Перенос: ${formatDay(e.fromDate)}, ${e.fromTime} → ${formatDay(e.toDate)}, ${e.toTime}`
              : e.kind === 'over'
                ? `Сверх правил канала ${e.note}`
                : `Бронь ${inPast(e) ? 'задним числом' : 'после дедлайна'}: ${formatDay(e.toDate)}, ${e.toTime}`}
            {e.kind === 'moved' && e.late && (
              <span className="font-normal text-warning">
                {' '}
                · {inPast(e) ? 'задним числом' : 'после дедлайна'}
              </span>
            )}
          </p>
          {e.reason && (
            <p className="whitespace-pre-line text-ink [overflow-wrap:anywhere]">
              {e.reason}
            </p>
          )}
          <p className="text-xs text-ink-muted">
            {e.createdBy}, {formatMoment(e.createdAt)}
          </p>
        </li>
      ))}
    </ul>
  )
}
