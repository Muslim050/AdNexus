import 'server-only'
import { and, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm'
import { getDb } from '@/db'
import {
  advertisers,
  bookingFacts,
  bookings,
  orderItems,
  orderServices,
  orders,
  placementFormats,
} from '@/db/schema'
import { requireRight } from '@/lib/auth'
import { formatDay } from '@/lib/dates'
import { brandKey, parseDeliveryKey } from '@/lib/deliveries'
import type { SessionUser } from '@/lib/roles'
import { factsOf } from './banners'
import { bookingsQuery, withDetails } from './bookings'
import { visibleOrders } from './clientScope'
import { planned } from './facts'
import { itemPaidSql } from './payments'

export const DELIVERY_PAGE_SIZE = 20
/** Старые заказы в список не берём: по прямой ссылке они открываются. */
const MAX_ORDERS = 300

/** Виден ли человеку сам заказ: номер, позиции и суммы. */
const seesOrder = (user: SessionUser) =>
  sql<boolean>`(${visibleOrders(user) ?? sql`true`})`

/** Сколько обязательств, сколько исполнено и сколько ждут факта. */
const progress = {
  total: sql<number>`count(*)::int`,
  done: sql<number>`(count(*) filter (where ${bookingFacts.outcome} = 'published'))::int`,
  waiting: sql<number>`(count(*) filter (where ${bookingFacts.bookingId} is null and ${planned} <= now()))::int`,
}

/** Заказ для списка. Чужой — без номера и состава: только бренд и кампания. */
async function ordersOf(user: SessionUser, where?: SQL) {
  const db = getDb()
  const found = await db
    .select({
      id: orders.id,
      number: orders.number,
      brand: advertisers.name,
      campaignName: orders.campaignName,
      visible: seesOrder(user),
      items: sql<string>`(select string_agg(i.name, ', ' order by i.position, i.id) from order_items i where i.order_id = ${orders.id})`,
    })
    .from(orders)
    .innerJoin(advertisers, eq(advertisers.id, orders.advertiserId))
    .where(where)
    .orderBy(sql`${orders.number} desc`)
    .limit(MAX_ORDERS)
  if (!found.length) return []
  const ids = found.map((o) => o.id)
  const [slots, services] = await Promise.all([
    db
      .select({
        orderId: orderItems.orderId,
        from: sql<string>`min(${bookings.date})::text`,
        ...progress,
      })
      .from(bookings)
      .innerJoin(orderItems, eq(orderItems.id, bookings.orderItemId))
      .leftJoin(bookingFacts, eq(bookingFacts.bookingId, bookings.id))
      .where(inArray(orderItems.orderId, ids))
      .groupBy(orderItems.orderId),
    db
      .select({
        orderId: orderItems.orderId,
        total: sql<number>`count(*)::int`,
        done: sql<number>`count(${orderServices.doneAt})::int`,
      })
      .from(orderServices)
      .innerJoin(orderItems, eq(orderItems.id, orderServices.orderItemId))
      .where(inArray(orderItems.orderId, ids))
      .groupBy(orderItems.orderId),
  ])
  return found.map((o) => {
    const slot = slots.find((s) => s.orderId === o.id)
    const service = services.find((s) => s.orderId === o.id)
    return {
      key: o.id,
      label: (o.visible
        ? [`№ ${o.number}`, o.brand, o.items]
        : // Без номера два заказа одной кампании различает только дата.
          [o.brand, o.campaignName, slot && `с ${formatDay(slot.from)}`]
      )
        .filter(Boolean)
        .join(' · '),
      visible: o.visible,
      total: (slot?.total ?? 0) + (service?.total ?? 0),
      done: (slot?.done ?? 0) + (service?.done ?? 0),
      waiting: slot?.waiting ?? 0,
    }
  })
}

/** Одиночные брони, собранные по бренду: заказа у них нет, а работа есть. */
async function singlesOf(brandId?: string | null) {
  const rows = await getDb()
    .select({
      brandId: bookings.advertiserId,
      brand: advertisers.name,
      ...progress,
    })
    .from(bookings)
    .leftJoin(advertisers, eq(advertisers.id, bookings.advertiserId))
    .leftJoin(bookingFacts, eq(bookingFacts.bookingId, bookings.id))
    .where(
      and(
        isNull(bookings.orderItemId),
        brandId === undefined ? undefined : ofBrand(brandId),
      ),
    )
    .groupBy(bookings.advertiserId, advertisers.name)
    .orderBy(sql`max(${bookings.date}) desc`, bookings.advertiserId)
  return rows.map(({ brandId: id, brand, ...counts }) => ({
    key: brandKey(id),
    label: `Без заказа · ${brand ?? 'без рекламодателя'}`,
    visible: false,
    ...counts,
  }))
}

const ofBrand = (id: string | null) =>
  id ? eq(bookings.advertiserId, id) : isNull(bookings.advertiserId)

/** Что можно выбрать: заказы, новые сверху, и одиночные брони по брендам. */
export async function deliveryOptions() {
  const user = await requireRight('facts.read')
  const [found, singles] = await Promise.all([ordersOf(user), singlesOf()])
  return [...found, ...singles]
}

export type DeliveryOption = Awaited<ReturnType<typeof deliveryOptions>>[number]

/** Стоимость заказа, сколько на него зачтено и чей договор, если агентства. */
async function moneyOf(orderId: string) {
  const [row] = await getDb()
    .select({
      total: sql<string>`coalesce(sum(${orderItems.amount}), 0)`,
      paid: sql<string>`coalesce(sum(${itemPaidSql} + (
        select coalesce(sum(a.amount), 0) from payment_allocations a
        join bookings b on b.id = a.booking_id
        where b.order_item_id = ${orderItems.id})), 0)`,
      agencyName: sql<string | null>`max((
        select a.name from contracts k join advertisers a on a.id = k.advertiser_id
        where k.id = ${orders.contractId} and a.kind = 'agency'))`,
    })
    .from(orderItems)
    // С одной таблицей drizzle пишет колонки без её имени, и `id` в подзапросе
    // стал бы id брони.
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .where(eq(orders.id, orderId))
  return {
    total: Number(row?.total ?? 0),
    paid: Number(row?.paid ?? 0),
    agencyName: row?.agencyName ?? null,
  }
}

/** Услуги и баннеры страницы. Факт показов внутренний, а раздел — тоже. */
async function servicesOf(ids: string[], visible: boolean) {
  if (!ids.length) return []
  const [rows, facts] = await Promise.all([
    getDb()
      .select({
        id: orderServices.id,
        name: orderServices.name,
        itemName: orderItems.name,
        unit: orderServices.unit,
        quantity: orderServices.quantity,
        note: orderServices.note,
        dueDate: orderServices.dueDate,
        /** Первый день показа; null — не баннер. */
        startDate: orderServices.startDate,
        measure: placementFormats.banner,
        doneAt: orderServices.doneAt,
        doneBy: orderServices.doneBy,
      })
      .from(orderServices)
      .innerJoin(orderItems, eq(orderItems.id, orderServices.orderItemId))
      .innerJoin(
        placementFormats,
        eq(placementFormats.id, orderServices.formatId),
      )
      .where(inArray(orderServices.id, ids)),
    factsOf(ids),
  ])
  return rows.map((r) => ({
    ...r,
    itemName: visible ? r.itemName : null,
    doneAt: r.doneAt?.toISOString() ?? null,
    facts: facts.get(r.id) ?? [],
  }))
}

/**
 * Обязательства заказа или одиночные брони бренда, страницами. null — такого
 * заказа нет. В заказе они идут по порядку выхода, а одиночные брони копятся
 * годами, поэтому новые сверху.
 */
export async function delivery(rawKey: string, asked: number) {
  const user = await requireRight('facts.read')
  const key = parseDeliveryKey(rawKey)
  if (!key) return null
  const [option] =
    'orderId' in key
      ? await ordersOf(user, eq(orders.id, key.orderId))
      : await singlesOf(key.brandId)
  if (!option) return null

  const db = getDb()
  const slotRows = db
    .select({
      id: bookings.id,
      at: sql<string>`${bookings.date}::text || ' ' || ${bookings.time}`,
    })
    .from(bookings)
  const [slotIds, serviceIds, money] =
    'orderId' in key
      ? await Promise.all([
          slotRows
            .innerJoin(orderItems, eq(orderItems.id, bookings.orderItemId))
            .where(eq(orderItems.orderId, key.orderId)),
          db
            .select({
              id: orderServices.id,
              at: sql<string>`coalesce(${orderServices.startDate}, ${orderServices.dueDate})::text`,
            })
            .from(orderServices)
            .innerJoin(orderItems, eq(orderItems.id, orderServices.orderItemId))
            .where(eq(orderItems.orderId, key.orderId)),
          option.visible ? moneyOf(key.orderId) : null,
        ])
      : [
          await slotRows.where(
            and(isNull(bookings.orderItemId), ofBrand(key.brandId)),
          ),
          [],
          null,
        ]
  const direction = 'orderId' in key ? 1 : -1
  const all = [...slotIds, ...serviceIds].sort(
    (a, b) =>
      direction * (a.at.localeCompare(b.at) || a.id.localeCompare(b.id)),
  )
  const pages = Math.max(1, Math.ceil(all.length / DELIVERY_PAGE_SIZE))
  const page = Math.min(Math.max(1, asked), pages)
  const start = (page - 1) * DELIVERY_PAGE_SIZE
  const shown = all.slice(start, start + DELIVERY_PAGE_SIZE).map((r) => r.id)
  const isSlot = new Set(slotIds.map((r) => r.id))

  const [slots, services] = await Promise.all([
    bookingsQuery(
      inArray(
        bookings.id,
        shown.filter((id) => isSlot.has(id)),
      ),
    ).then(withDetails),
    servicesOf(
      shown.filter((id) => !isSlot.has(id)),
      option.visible,
    ),
  ])
  const obligation = (id: string, i: number) => {
    const n = start + i + 1
    const slot = slots.find((s) => s.id === id)
    if (slot) return { kind: 'slot' as const, n, slot }
    const service = services.find((s) => s.id === id)
    return service && { kind: 'service' as const, n, service }
  }
  return {
    ...option,
    /** Заказ, который человек вправе открыть. */
    orderId: 'orderId' in key && option.visible ? key.orderId : null,
    single: !('orderId' in key),
    money,
    page,
    total: all.length,
    // Бронь могли снять между запросами — её просто нет.
    obligations: shown.map(obligation).filter((o) => o !== undefined),
  }
}

export type Delivery = NonNullable<Awaited<ReturnType<typeof delivery>>>
export type Obligation = Delivery['obligations'][number]
export type ServiceObligation = Extract<
  Obligation,
  { kind: 'service' }
>['service']
