import { formatDay, formatMoment } from '@/lib/dates'
import type { BookingEvent } from './types'

/** История брони: переносы и брони после дедлайна, новые сверху. */
export function EventsBlock({ events }: { events: BookingEvent[] }) {
  return (
    <ul className="space-y-3">
      {events.map((e) => (
        <li key={e.id} className="space-y-0.5 text-sm">
          <p className="font-semibold text-ink tnum">
            {e.kind === 'moved' && e.fromDate
              ? `Перенос: ${formatDay(e.fromDate)}, ${e.fromTime} → ${formatDay(e.toDate)}, ${e.toTime}`
              : `Бронь после дедлайна: ${formatDay(e.toDate)}, ${e.toTime}`}
            {e.kind === 'moved' && e.late && (
              <span className="font-normal text-warning">
                {' '}
                · после дедлайна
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
