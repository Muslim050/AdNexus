import 'server-only'
import {
  and,
  asc,
  count,
  countDistinct,
  desc,
  eq,
  ilike,
  inArray,
  or,
  sql,
  type SQL,
} from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { getDb } from '@/db'
import {
  advertisers,
  bookingFacts,
  bookings,
  contracts,
  orderItems,
  orderServices,
  orders,
  payments as paymentsTable,
  users,
} from '@/db/schema'
import { requireRight } from '@/lib/auth'
import { orderSummary, type PlanFilter } from '@/lib/orderPlan'
import { isUuid } from '@/lib/packages'
import { isStaffRole } from '@/lib/roles'
import { todayTashkent } from '@/lib/week'
import { factsOf } from './banners'
import { bookingsQuery, withDetails } from './bookings'
import { visibleOrders } from './clientScope'
import {
  advancesOf,
  charges,
  itemPaidSql,
  listPayments,
  paidSql,
} from './payments'

export const PLANS_PAGE_SIZE = 20

/** Сторона договора: сам бренд или его агентство. */
const client = alias(advertisers, 'client')

/** Заказы с клиентом и договором. Ключ формы (`request_key`) не отдаём. */
const ordersQuery = (where: SQL | undefined) =>
  getDb()
    .select({
      id: orders.id,
      number: orders.number,
      campaignName: orders.campaignName,
      comment: orders.comment,
      createdBy: orders.createdBy,
      createdAt: orders.createdAt,
      advertiserId: orders.advertiserId,
      advertiserName: advertisers.name,
      advertiserLogo: advertisers.logo,
      advertiserColor: advertisers.color,
      contractId: orders.contractId,
      paymentDue: orders.paymentDue,
      contractNumber: contracts.number,
      agencyName: sql<
        string | null
      >`case when ${client.kind} = 'agency' then ${client.name} end`,
      managerName: users.name,
    })
    .from(orders)
    .innerJoin(advertisers, eq(advertisers.id, orders.advertiserId))
    .innerJoin(contracts, eq(contracts.id, orders.contractId))
    .innerJoin(client, eq(client.id, contracts.advertiserId))
    .innerJoin(users, eq(users.id, orders.managerId))
    .where(where)

const itemsOf = (orderIds: string[]) =>
  getDb()
    .select({
      id: orderItems.id,
      orderId: orderItems.orderId,
      name: orderItems.name,
      unit: orderItems.unit,
      quantity: orderItems.quantity,
      discount: orderItems.discount,
      amount: orderItems.amount,
      /** Зачтено на саму позицию — у той, где нет публикаций. */
      paid: itemPaidSql,
      isPackage: sql<boolean>`${orderItems.packageId} is not null`,
    })
    .from(orderItems)
    .where(inArray(orderItems.orderId, orderIds))
    .orderBy(asc(orderItems.position), asc(orderItems.id))

const servicesOf = (orderIds: string[]) =>
  getDb()
    .select({
      id: orderServices.id,
      itemId: orderServices.orderItemId,
      orderId: orderItems.orderId,
      name: orderServices.name,
      unit: orderServices.unit,
      quantity: orderServices.quantity,
      note: orderServices.note,
      dueDate: orderServices.dueDate,
      startDate: orderServices.startDate,
      doneAt: orderServices.doneAt,
      doneBy: orderServices.doneBy,
    })
    .from(orderServices)
    .innerJoin(orderItems, eq(orderItems.id, orderServices.orderItemId))
    .where(inArray(orderItems.orderId, orderIds))
    .orderBy(asc(orderServices.position), asc(orderServices.id))

/** Всё вышло и сделано — то же, что `completed` в `orderSummary`. */
const completed = sql`(
  not exists (
    select 1 from order_items i
    join bookings b on b.order_item_id = i.id
    left join booking_facts f on f.booking_id = b.id
    where i.order_id = ${orders.id} and f.outcome is distinct from 'published')
  and not exists (
    select 1 from order_items i
    join order_services s on s.order_item_id = i.id
    where i.order_id = ${orders.id} and s.done_at is null))`

/**
 * Страница заказов, новые сверху: состав, сколько вышло и оплачено. Страницы
 * уже нет (старая ссылка, заказы отменили) — отдаём последнюю.
 */
export async function listPlans({
  q,
  state = 'all',
  page: asked,
}: {
  q?: string
  state?: PlanFilter
  page: number
}) {
  const scope = visibleOrders(await requireRight('money.read'))
  const db = getDb()
  const like = q && `%${q.replace(/[\\%_]/g, '\\$&')}%`
  const where = and(
    scope,
    state === 'all'
      ? undefined
      : state === 'done'
        ? completed
        : sql`not ${completed}`,
    like
      ? or(
          // «№ 12» и «12» — номер целиком, а не всё, где есть 12.
          sql`${orders.number}::text = ${q.replace(/^№\s*/, '')}`,
          ilike(orders.campaignName, like),
          ilike(orders.comment, like),
          ilike(advertisers.name, like),
          ilike(contracts.number, like),
          sql`exists (select 1 from ${orderItems} i where i.order_id = ${orders.id} and i.name ilike ${like})`,
        )
      : undefined,
  )

  const [found, [total]] = await Promise.all([
    ordersQuery(where)
      .orderBy(desc(orders.number))
      .limit(PLANS_PAGE_SIZE)
      .offset((asked - 1) * PLANS_PAGE_SIZE),
    db
      .select({ n: count() })
      .from(orders)
      .innerJoin(advertisers, eq(advertisers.id, orders.advertiserId))
      .innerJoin(contracts, eq(contracts.id, orders.contractId))
      .where(where),
  ])
  if (!found.length) {
    const last = Math.max(1, Math.ceil((total?.n ?? 0) / PLANS_PAGE_SIZE))
    if (asked > last) return listPlans({ q, state, page: last })
    return { rows: [], total: total?.n ?? 0, page: asked }
  }

  const ids = found.map((o) => o.id)
  const [items, services, publications] = await Promise.all([
    itemsOf(ids),
    servicesOf(ids),
    db
      .select({
        orderId: orderItems.orderId,
        itemId: orderItems.id,
        date: bookings.date,
        amount: bookings.amount,
        paid: paidSql,
        outcome: bookingFacts.outcome,
      })
      .from(bookings)
      .innerJoin(orderItems, eq(orderItems.id, bookings.orderItemId))
      .leftJoin(bookingFacts, eq(bookingFacts.bookingId, bookings.id))
      .where(inArray(orderItems.orderId, ids)),
  ])

  const today = todayTashkent()
  return {
    total: total?.n ?? 0,
    page: asked,
    rows: found.map((o) => {
      const own = <T extends { orderId: string }>(list: T[]) =>
        list.filter((x) => x.orderId === o.id)
      return {
        id: o.id,
        number: o.number,
        campaignName: o.campaignName,
        advertiserName: o.advertiserName,
        advertiserLogo: o.advertiserLogo,
        advertiserColor: o.advertiserColor,
        agencyName: o.agencyName,
        items: own(items).map(({ id, name, quantity, isPackage }) => ({
          id,
          name,
          quantity,
          isPackage,
        })),
        summary: orderSummary(
          {
            items: own(items),
            publications: own(publications),
            services: own(services).map((s) => ({
              dueDate: s.dueDate,
              done: s.doneAt !== null,
              isBanner: s.startDate !== null,
            })),
            paymentDue: o.paymentDue,
          },
          today,
        ),
      }
    }),
  }
}

export type PlanRow = Awaited<ReturnType<typeof listPlans>>['rows'][number]

/**
 * Все заказы, что видны человеку: сколько их, сколько стоят, сколько зачтено и
 * осталось. Остаток — по строкам, как в карточке заказа: переплата одной
 * публикации не гасит долг другой, поэтому он бывает больше `total - paid`.
 */
export async function ordersMoney() {
  const scope = visibleOrders(await requireRight('money.read'))
  const db = getDb()
  const sums = db
    .select({
      count: countDistinct(orders.id),
      total: sql<string>`coalesce(sum(${orderItems.amount}), 0)`,
      paid: sql<string>`coalesce(sum(${itemPaidSql} + (
        select coalesce(sum(a.amount), 0) from payment_allocations a
        join bookings b on b.id = a.booking_id
        where b.order_item_id = ${orderItems.id})), 0)`,
    })
    .from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .where(scope)
  const [[row], { rows }] = await Promise.all([
    sums,
    db.execute<{ left: string }>(sql`
      select coalesce(sum(c.due), 0) as left
      from ${charges} c join orders on orders.id = c.order_id
      ${scope ? sql`where ${scope}` : sql``}`),
  ])
  return {
    count: row?.count ?? 0,
    total: Number(row?.total ?? 0),
    paid: Number(row?.paid ?? 0),
    left: Number(rows[0]?.left ?? 0),
  }
}

/**
 * Карточка заказа: позиции, их публикации и услуги. null — заказа нет или он
 * чужой: разницы не показываем.
 */
export async function orderPlan(id: string) {
  const user = await requireRight('money.read')
  const internal = isStaffRole(user.role)
  if (!isUuid(id)) return null
  const [order] = await ordersQuery(and(eq(orders.id, id), visibleOrders(user)))
  if (!order) return null

  const [items, services, slots, payments, advances] = await Promise.all([
    itemsOf([id]),
    servicesOf([id]),
    bookingsQuery(eq(orders.id, id))
      .orderBy(asc(bookings.date), asc(bookings.time), asc(bookings.id))
      .then(withDetails),
    listPayments(
      sql`exists (select 1 from payment_allocations a left join bookings b on b.id = a.booking_id join order_items i on i.id = coalesce(a.order_item_id, b.order_item_id) where a.payment_id = ${paymentsTable.id} and i.order_id = ${id}::uuid)`,
    ),
    advancesOf([order.contractId]),
  ])
  const facts = internal
    ? await factsOf(services.filter((s) => s.startDate).map((s) => s.id))
    : null
  return {
    ...order,
    createdAt: order.createdAt.toISOString(),
    /** Поступления, часть которых ушла на этот заказ. */
    payments,
    /** Незачтённые деньги договора. */
    advance: Number(advances.get(order.contractId) ?? 0),
    items: items.map((item) => ({
      ...item,
      slots: slots.filter((s) => s.orderItemId === item.id),
      services: services
        .filter((s) => s.itemId === item.id)
        .map((s) => ({
          id: s.id,
          name: s.name,
          unit: s.unit,
          quantity: s.quantity,
          note: s.note,
          dueDate: s.dueDate,
          /** Первый день показа; null — не баннер. */
          startDate: s.startDate,
          /** Показы по факту; null — не баннер или смотрит клиент. */
          facts: facts && s.startDate ? (facts.get(s.id) ?? []) : null,
          doneAt: s.doneAt?.toISOString() ?? null,
          // Кто отметил — внутренняя кухня площадки.
          doneBy: internal ? s.doneBy : '',
        })),
    })),
    summary: orderSummary(
      {
        items,
        publications: slots.map((s) => ({
          itemId: s.orderItemId ?? '',
          date: s.date,
          amount: s.amount,
          paid: s.paid,
          outcome: s.fact?.outcome ?? null,
        })),
        services: services.map((s) => ({
          dueDate: s.dueDate,
          done: s.doneAt !== null,
          isBanner: s.startDate !== null,
        })),
        paymentDue: order.paymentDue,
      },
      todayTashkent(),
    ),
  }
}

export type OrderPlan = NonNullable<Awaited<ReturnType<typeof orderPlan>>>
export type PlanItem = OrderPlan['items'][number]
