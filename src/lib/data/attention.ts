import 'server-only'
import { and, between, count, eq, isNull, sql } from 'drizzle-orm'
import { getDb } from '@/db'
import { bookingFacts, bookingMaterials, bookings } from '@/db/schema'
import { requireRole } from '@/lib/auth'
import { EDITORS } from '@/lib/roles'
import { AHEAD_DAYS } from '@/lib/today'
import { addDays, todayTashkent } from '@/lib/week'
import { pricedBookings } from './clientScope'
import { planned } from './facts'

export interface AttentionItem {
  label: string
  count: number
  href: string
}

/**
 * Что ждёт сотрудника: новые заявки, материалы ближайших публикаций и
 * вышедшие без факта. Это колокольчик в шапке — счётчики без выборки строк.
 */
export async function attentionItems(): Promise<AttentionItem[]> {
  // Чужие публикации менеджер не меняет — и ждать его они не могут.
  const his = pricedBookings(await requireRole(EDITORS))
  const db = getDb()
  const today = todayTashkent()
  const [[sent], [materials], [noFact]] = await Promise.all([
    db
      .select({ n: count() })
      .from(bookings)
      .where(and(eq(bookings.status, 'sent'), his)),
    // Тот же срок, что на «Рабочем дне»: счётчик ведёт туда.
    db
      .select({ n: count() })
      .from(bookings)
      .innerJoin(bookingMaterials, eq(bookingMaterials.bookingId, bookings.id))
      .leftJoin(bookingFacts, eq(bookingFacts.bookingId, bookings.id))
      .where(
        and(
          his,
          between(bookings.date, today, addDays(today, AHEAD_DAYS)),
          sql`${planned} > now()`,
          isNull(bookingFacts.bookingId),
          eq(bookingMaterials.status, 'pending'),
          sql`not exists (select 1 from ${bookingMaterials} newer where newer.booking_id = ${bookings.id} and newer.version > ${bookingMaterials.version})`,
        ),
      ),
    db
      .select({ n: count() })
      .from(bookings)
      .leftJoin(bookingFacts, eq(bookingFacts.bookingId, bookings.id))
      .where(
        and(his, sql`${planned} <= now()`, isNull(bookingFacts.bookingId)),
      ),
  ])
  return [
    {
      label: 'Новые заявки — статус «Отправлен»',
      count: sent?.n ?? 0,
      href: '/orders?status=sent&month=all',
    },
    {
      label: 'Материалы ждут согласования — сегодня и 3 дня вперёд',
      count: materials?.n ?? 0,
      href: '/today',
    },
    {
      label: 'Вышли, а факт не внесён',
      count: noFact?.n ?? 0,
      href: '/facts?month=all&verdict=waiting',
    },
  ]
}
