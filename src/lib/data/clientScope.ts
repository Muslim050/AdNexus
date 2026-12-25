import 'server-only'
import { and, eq, isNull, or, sql, type Column, type SQL } from 'drizzle-orm'
import { bookings, contracts, orders } from '@/db/schema'
import type { Viewer } from '@/lib/visibility'

/*
  Чьё это — условия для запросов. Сотруднику — undefined, то есть всё; учётке
  без бренда — ничего. Агентство видит то, что идёт по его договорам, бренд —
  свои публикации. То же правило для уже прочитанной строки — `bookingAccess`
  в lib/visibility.ts: меняются только вместе.
*/

const NOTHING = sql`false`

const byOwnContract = (contractId: Column, clientId: string) =>
  sql`${contractId} in (select k.id from contracts k where k.advertiser_id = ${clientId}::uuid)`

/** Публикации, которые клиент видит. Деньги — не у всех: `pricedBookings`. */
export function visibleBookings(user: Viewer): SQL | undefined {
  if (user.role !== 'advertiser') return undefined
  if (!user.advertiserId) return NOTHING
  return user.isAgency
    ? byOwnContract(bookings.contractId, user.advertiserId)
    : eq(bookings.advertiserId, user.advertiserId)
}

/** Публикации, у которых клиент видит суммы и договор: договор — его. */
export function pricedBookings(user: Viewer): SQL | undefined {
  if (user.role !== 'advertiser') return undefined
  if (!user.advertiserId) return NOTHING
  return and(
    visibleBookings(user),
    or(
      isNull(bookings.contractId),
      byOwnContract(bookings.contractId, user.advertiserId),
    ),
  )
}

/** Публикации, которые клиент вправе менять. Агентство только смотрит. */
export const writableBookings = (user: Viewer): SQL | undefined =>
  user.isAgency ? NOTHING : pricedBookings(user)

export function visibleContracts(user: Viewer): SQL | undefined {
  if (user.role !== 'advertiser') return undefined
  return user.advertiserId
    ? eq(contracts.advertiserId, user.advertiserId)
    : NOTHING
}

/** Заказ — это цены и договор: бренду заказы агентства не видны совсем. */
export function visibleOrders(user: Viewer): SQL | undefined {
  if (user.role !== 'advertiser') return undefined
  if (!user.advertiserId) return NOTHING
  return and(
    byOwnContract(orders.contractId, user.advertiserId),
    user.isAgency ? undefined : eq(orders.advertiserId, user.advertiserId),
  )
}
