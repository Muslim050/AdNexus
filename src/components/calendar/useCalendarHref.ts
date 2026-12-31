import { useSearchParams } from 'next/navigation'
import {
  KEPT_PARAMS,
  calendarHref,
  type BANNERS_VIEW,
  type CalendarView,
} from './types'

/**
 * Ссылка на вид и день календаря; список справа и площадка «Слотов» остаются.
 * `format` — другая площадка.
 */
export function useCalendarHref() {
  const params = useSearchParams()
  return (
    view: CalendarView | typeof BANNERS_VIEW,
    date?: string,
    format?: string,
  ) =>
    calendarHref(
      view,
      date,
      KEPT_PARAMS.flatMap((key): [string, string][] => {
        const value = key === 'format' && format ? format : params.get(key)
        return value ? [[key, value]] : []
      }),
    )
}
