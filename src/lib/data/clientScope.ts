import 'server-only'
import { and, eq, isNull, or, sql, type Column, type SQL } from 'drizzle-orm'
import { bookings, contracts, orders } from '@/db/schema'
import { grantOf, isStaffRole, type Right } from '@/lib/roles'
import type { Viewer } from '@/lib/visibility'

/*
  Чьё это — условия для запросов; undefined — видно всё. Деньги принадлежат
  стороне договора: их видит она сама и её ответственный менеджер. Агентство
  видит то, что идёт по его договорам, бренд и менеджер бренда — публикации, но
  без сумм агентства. То же правило для уже прочитанной строки —
  `bookingAccess` в lib/visibility.ts: меняются только вместе.
*/

const NOTHING = sql`false`

/**
 * Клиенты, до которых у человека достаёт право: все, те, за кого отвечает
 * менеджер, или сам рекламодатель. Права нет — никто.
 */
export function ownClient(
  clientId: Column | SQL,
  user: Viewer,
  right: Right = 'money.read',
): SQL | undefined {
  const grant = grantOf(user.role, right)
  if (grant === 'all') return undefined
  if (grant === 'own' && isStaffRole(user.role)) {
    return sql`${clientId} in (select m.id from advertisers m where m.manager_id = ${user.id}::uuid)`
  }
  return grant === 'own' && user.advertiserId
    ? sql`${clientId} = ${user.advertiserId}::uuid`
    : NOTHING
}

/** Договор его клиента: по нему видны деньги. */
export function ownContract(
  contractId: Column,
  user: Viewer,
  right?: Right,
): SQL | undefined {
  const own = ownClient(sql.raw('k.advertiser_id'), user, right)
  return (
    own && sql`${contractId} in (select k.id from contracts k where ${own})`
  )
}

/** Кто отвечает за деньги брони — для `bookingAccess`. */
export const clientManagerId = sql<string | null>`(
  select m.manager_id from advertisers m where m.id = case
    when bookings.contract_id is null then bookings.advertiser_id
    else (select k.advertiser_id from contracts k where k.id = bookings.contract_id)
  end)`

/** Публикации, которые человек видит. Деньги — не у всех: `pricedBookings`. */
export function visibleBookings(user: Viewer): SQL | undefined {
  if (isStaffRole(user.role)) return undefined
  return user.isAgency
    ? ownContract(bookings.contractId, user)
    : ownClient(bookings.advertiserId, user)
}

/** Публикации, у которых видны суммы и договор, а с `right` — доступно оно. */
export function pricedBookings(user: Viewer, right?: Right): SQL | undefined {
  const own = ownContract(bookings.contractId, user, right)
  if (!own) return undefined
  return and(
    visibleBookings(user),
    or(
      own,
      and(
        isNull(bookings.contractId),
        ownClient(bookings.advertiserId, user, right),
      ),
    ),
  )
}

/** Публикации, которые человек вправе менять. Агентство только смотрит. */
export const writableBookings = (
  user: Viewer,
  right: Right,
): SQL | undefined => (user.isAgency ? NOTHING : pricedBookings(user, right))

export const visibleContracts = (user: Viewer): SQL | undefined =>
  ownClient(contracts.advertiserId, user)

/** Заказ — это цены и договор: чужому он не виден совсем. */
export const visibleOrders = (user: Viewer): SQL | undefined =>
  and(
    ownContract(orders.contractId, user),
    user.role === 'advertiser' && user.advertiserId && !user.isAgency
      ? eq(orders.advertiserId, user.advertiserId)
      : undefined,
  )
