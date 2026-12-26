import 'server-only'
import { sql, type SQL } from 'drizzle-orm'
import { getDb } from '@/db'
import { grantOf, ownsClient, type Right, type SessionUser } from '@/lib/roles'
import { NOT_YOUR_CLIENT } from '@/lib/visibility'
import { clientManagerId } from './clientScope'

const ofClient = (id: SQL) =>
  sql`select a.manager_id from advertisers a where a.id = (${id})`
const ofContract = (id: SQL) =>
  ofClient(sql`select k.advertiser_id from contracts k where k.id = (${id})`)
const ofBooking = (id: SQL) =>
  sql`select ${clientManagerId} as manager_id from bookings where bookings.id = (${id})`

/** Кто отвечает за клиента, которого касается запись. */
const LEAD = {
  client: (id) => ofClient(sql`select ${id}`),
  /** Вход рекламодателя в кабинет. */
  account: (id) =>
    ofClient(sql`select u.advertiser_id from users u where u.id = ${id}`),
  contract: (id) => ofContract(sql`select ${id}`),
  order: (id) =>
    ofContract(sql`select o.contract_id from orders o where o.id = ${id}`),
  service: (id) =>
    ofContract(sql`select o.contract_id from order_services s
      join order_items i on i.id = s.order_item_id
      join orders o on o.id = i.order_id where s.id = ${id}`),
  payment: (id) =>
    ofContract(sql`select p.contract_id from payments p where p.id = ${id}`),
  /** Зачёт поступления. */
  allocation: (id) =>
    ofContract(sql`select p.contract_id from payments p
      join payment_allocations l on l.payment_id = p.id where l.id = ${id}`),
  report: (id) =>
    ofContract(
      sql`select r.contract_id from client_reports r where r.id = ${id}`,
    ),
  document: (id) =>
    ofContract(sql`select d.contract_id from documents d where d.id = ${id}`),
  /** КП — ответственного за клиента, а без карточки клиента — автора. */
  offer: (id) =>
    sql`select case when f.advertiser_id is null then f.owner_id
      else (select a.manager_id from advertisers a where a.id = f.advertiser_id)
      end as manager_id from offers f where f.id = ${id}`,
  link: (id) =>
    ofClient(sql`select l.agency_id from agency_brands l where l.id = ${id}`),
  booking: (id) => ofBooking(sql`select ${id}`),
  material: (id) =>
    ofBooking(
      sql`select t.booking_id from booking_materials t where t.id = ${id}`,
    ),
  stat: (id) =>
    ofBooking(sql`select t.booking_id from fact_stats t where t.id = ${id}`),
} satisfies Record<string, (id: SQL) => SQL>

/**
 * Отказ сотруднику, если право `right` до клиента этой записи не достаёт; null
 * — можно. Записи уже нет
 * — тоже null: об этом скажет само действие.
 */
export async function notYourClient(
  right: Right,
  what: keyof typeof LEAD,
  id: string,
  user: SessionUser,
): Promise<{ error: string } | null> {
  if (grantOf(user.role, right) === 'all') return null
  // Postgres читает uuid и без дефисов, и в скобках: действие такую запись
  // найдёт, значит и проверка должна. Остальное он не примет вовсе.
  const hex = id.replace(/[^0-9a-f]/gi, '')
  if (hex.length !== 32) return null
  const { rows } = await getDb().execute<{ manager_id: string | null }>(
    LEAD[what](sql`${hex}::uuid`),
  )
  return !rows.length || ownsClient(user, rows[0].manager_id, right)
    ? null
    : { error: NOT_YOUR_CLIENT }
}
