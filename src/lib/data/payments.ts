import 'server-only'
import { and, asc, eq, inArray, sql, type SQL } from 'drizzle-orm'
import { getDb } from '@/db'
import {
  bookings,
  contracts,
  orderItems,
  orders,
  paymentAllocations,
  payments,
  placementFormats,
} from '@/db/schema'
import { requireRight } from '@/lib/auth'
import { uuids } from '@/lib/packages'
import { visibleContracts } from './clientScope'

/*
  Порядок блокировок везде один: договор, заказ, публикации по id, позиции.
  Все, кто раскладывает деньги договора, стоят в очереди на его строке.
*/

/**
 * Первый запрос батча с деньгами. «no key»: брони и заказы, которые в это время
 * ссылаются на договор, не ждут.
 */
export const lockContract = (id: string | SQL) =>
  getDb()
    .select({ id: contracts.id })
    .from(contracts)
    .where(eq(contracts.id, id))
    .for('no key update')

/** Держит заказ до конца транзакции: его позиции меняют по очереди. */
export const lockOrder = (id: string) =>
  getDb()
    .select({ id: orders.id })
    .from(orders)
    .where(eq(orders.id, id))
    .for('update')

/*
  Имена таблиц — текстом: в запросе из одной таблицы Drizzle пишет колонку без
  имени, и `id` внутри подзапроса стал бы id зачёта.
*/

/** Оплачено по брони — сумма зачётов. */
export const paidSql = sql<string>`coalesce((select sum(a.amount) from payment_allocations a where a.booking_id = bookings.id), 0)`

/** Оплачено по позиции без публикаций. */
export const itemPaidSql = sql<string>`coalesce((select sum(a.amount) from payment_allocations a where a.order_item_id = order_items.id), 0)`

/** Зачтено по строке `target`; с `at` — деньгами, поступившими к тому моменту. */
export const creditedSql = (target: SQL, at?: SQL) =>
  at
    ? sql`coalesce((select sum(a.amount) from payment_allocations a join payments p on p.id = a.payment_id where ${target} and p.paid_at <= ${at}), 0)`
    : sql`coalesce((select sum(a.amount) from payment_allocations a where ${target}), 0)`

/**
 * Всё, за что платят: публикации и позиции заказа без публикаций. `day` — дата
 * публикации или ранний срок услуги, `due` — сколько осталось: переплата одной
 * строки не гасит долг другой. `pay_by` — срок оплаты: у заказа свой, у одиночной
 * брони — договора, если её оформили не позже этой даты. `owed` — за строку уже
 * можно торопить: заявку ещё не приняли, а невышедшую публикацию не выпустили.
 *
 * С `at` — как было на тот момент: без строк, оформленных позже, и без денег,
 * поступивших позже. Снятый с тех пор зачёт или прежний срок не восстановить.
 */
export const chargesAt = (at?: SQL) => sql`(
  select c.*, greatest(c.amount - c.paid, 0) as due,
    c.status <> 'sent' and c.outcome is distinct from 'missed' as owed
  from (
    select b.id as booking_id, null::uuid as order_item_id, i.order_id,
      b.contract_id, b.advertiser_id, b.date as day, b.time, b.status, b.amount,
      ${creditedSql(sql`a.booking_id = b.id`, at)} as paid,
      case
        when i.id is not null then o.payment_due
        when k.payment_date >= (b.created_at at time zone 'Asia/Tashkent')::date then k.payment_date
      end as pay_by,
      f.outcome
    from bookings b
    left join order_items i on i.id = b.order_item_id
    left join orders o on o.id = i.order_id
    left join contracts k on k.id = b.contract_id
    left join booking_facts f on f.booking_id = b.id
    ${at ? sql`where b.created_at <= ${at}` : sql``}
    union all
    select null, i.id, i.order_id, o.contract_id, o.advertiser_id,
      (select min(s.due_date) from order_services s where s.order_item_id = i.id),
      '', 'received', i.amount,
      ${creditedSql(sql`a.order_item_id = i.id`, at)},
      o.payment_due, null
    from order_items i
    join orders o on o.id = i.order_id
    where not exists (select 1 from bookings b where b.order_item_id = i.id)
      ${at ? sql`and o.created_at <= ${at}` : sql``}
  ) c
)`

/** Те же строки, как они есть сейчас. */
export const charges = chargesAt()

/**
 * Раскладывает незачтённые деньги договора по неоплаченным строкам `target`
 * (условие на `c` из `charges`): с ранних поступлений на ранние публикации и
 * услуги, каждую до её суммы. Невышедшие публикации — последними: иначе деньги
 * уйдут в них, а за вышедшее останется просрочка. Деньги и долги — два отрезка
 * от нуля: зачёт — их пересечение. Только внутри батча после `lockContract` и
 * блокировки строк.
 */
export const allocate = (input: {
  contractId: string
  /** Только это поступление; без него — все авансы договора. */
  paymentId?: string
  target: SQL
  createdBy: string
}) =>
  getDb().execute<{ amount: string }>(sql`
    insert into payment_allocations (payment_id, booking_id, order_item_id, amount, created_by)
    select m.id, d.booking_id, d.order_item_id,
      least(m.upto, d.upto) - greatest(m.upto - m.free, d.upto - d.due),
      ${input.createdBy}
    from (
      select f.id, f.free, sum(f.free) over (order by f.paid_at, f.seq) as upto
      from (
        select p.id, p.paid_at, p.seq, p.amount
          - coalesce((select sum(a.amount) from payment_allocations a where a.payment_id = p.id), 0) as free
        from payments p
        where p.contract_id = ${input.contractId}::uuid
          ${input.paymentId ? sql`and p.id = ${input.paymentId}::uuid` : sql``}
      ) f
      where f.free > 0
    ) m
    join (
      select c.booking_id, c.order_item_id, c.due,
        sum(c.due) over (order by c.outcome is not distinct from 'missed', c.day, c.time, coalesce(c.booking_id, c.order_item_id)) as upto
      from ${charges} c
      where c.contract_id = ${input.contractId}::uuid and c.due > 0 and ${input.target}
    ) d on least(m.upto, d.upto) > greatest(m.upto - m.free, d.upto - d.due)
    returning amount`)

/**
 * У строк `where` (условие на `a`) нет зачётов, которых сотрудник не видел.
 * Увиденных стало меньше — не беда: эти деньги уже вернули в аванс.
 */
export const noUnseenMoney = (where: SQL, seen: unknown) =>
  sql`not exists (
    select 1 from payment_allocations a
    where (${where}) and a.id::text not in (
      select jsonb_array_elements_text(${JSON.stringify(uuids(seen))}::jsonb)
    ))`

/** Аванс — незачтённые деньги договора. Договоров без поступлений в ответе нет. */
export async function advancesOf(contractIds?: string[]) {
  if (contractIds && !contractIds.length) return new Map<string, string>()
  const rows = await getDb()
    .select({
      contractId: payments.contractId,
      advance: sql<string>`sum(payments.amount - coalesce((select sum(a.amount) from payment_allocations a where a.payment_id = payments.id), 0))`,
    })
    .from(payments)
    .where(contractIds ? inArray(payments.contractId, contractIds) : undefined)
    .groupBy(payments.contractId)
  return new Map(rows.map((r) => [r.contractId, r.advance]))
}

/** Куда ушли поступления: публикации и услуги по порядку выхода. */
export async function partsOf(paymentIds: string[]) {
  if (!paymentIds.length) return []
  return getDb()
    .select({
      id: paymentAllocations.id,
      paymentId: paymentAllocations.paymentId,
      amount: paymentAllocations.amount,
      bookingId: paymentAllocations.bookingId,
      itemId: paymentAllocations.orderItemId,
      name: sql<string>`coalesce(${placementFormats.name}, ${orderItems.name})`,
      date: bookings.date,
      orderId: orders.id,
      orderNumber: orders.number,
    })
    .from(paymentAllocations)
    .leftJoin(bookings, eq(bookings.id, paymentAllocations.bookingId))
    .leftJoin(placementFormats, eq(placementFormats.id, bookings.formatId))
    .leftJoin(
      orderItems,
      sql`${orderItems.id} = coalesce(${paymentAllocations.orderItemId}, ${bookings.orderItemId})`,
    )
    .leftJoin(orders, eq(orders.id, orderItems.orderId))
    .where(inArray(paymentAllocations.paymentId, paymentIds))
    .orderBy(asc(bookings.date), asc(bookings.time), asc(paymentAllocations.id))
}

/**
 * Поступления и куда они ушли. Клиенту — только по его договорам.
 */
export async function listPayments(where: SQL | undefined) {
  const user = await requireRight('money.read')
  const db = getDb()
  const rows = await db
    .select({
      id: payments.id,
      amount: payments.amount,
      paidAt: payments.paidAt,
      comment: payments.comment,
      createdBy: payments.createdBy,
    })
    .from(payments)
    .innerJoin(contracts, eq(contracts.id, payments.contractId))
    .where(and(where, visibleContracts(user)))
    .orderBy(asc(payments.paidAt), asc(payments.seq))
  if (!rows.length) return []

  const parts = await partsOf(rows.map((r) => r.id))
  return rows.map((r) => ({
    ...r,
    paidAt: r.paidAt.toISOString(),
    parts: parts.filter((p) => p.paymentId === r.id),
  }))
}

export type PaymentEntry = Awaited<ReturnType<typeof listPayments>>[number]
