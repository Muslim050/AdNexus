import 'server-only'
import { asc, between } from 'drizzle-orm'
import { bookings, placementFormats } from '@/db/schema'
import { requireRight } from '@/lib/auth'
import { reaches } from '@/lib/roles'
import { AHEAD_DAYS, attentionReasons } from '@/lib/today'
import { addDays, todayTashkent } from '@/lib/week'
import { bookingsQuery, withDetails } from './bookings'

/** Публикации сегодня и на ближайшие дни с тем, что по ним нужно сделать. */
export async function workday() {
  const { role } = await requireRight('facts.read')
  const today = todayTashkent()
  const now = new Date()
  const rows = await withDetails(
    await bookingsQuery(
      between(bookings.date, today, addDays(today, AHEAD_DAYS)),
    ).orderBy(
      asc(bookings.date),
      asc(bookings.time),
      asc(placementFormats.position),
      asc(bookings.id),
    ),
  )
  return {
    today,
    rows: rows.map((r) => ({
      ...r,
      // Чужую менеджер только смотрит, а редактора касаются материал и факт.
      reasons: attentionReasons(r, now).filter(
        ({ right }) => !r.moneyHidden || reaches(role, right, false),
      ),
    })),
  }
}
