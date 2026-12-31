import 'server-only'
import {
  and,
  asc,
  between,
  desc,
  eq,
  gte,
  inArray,
  lt,
  sql,
  type SQL,
} from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { getDb } from '@/db'
import {
  advertisers,
  bookingEvents,
  bookingFacts,
  bookingMaterials,
  bookings,
  contracts,
  orderItems,
  orders,
  placementFormats,
  users,
  paymentAllocations,
  payments,
} from '@/db/schema'
import { requireRight } from '@/lib/auth'
import { advancesOf, partsOf } from './payments'
import { LEADS, isStaffRole } from '@/lib/roles'
import { forViewer, visibleEvents } from '@/lib/visibility'
import { clearancesOf } from './clearance'
import { clientManagerId, visibleBookings } from './clientScope'
import { statNow, statsOf } from './stats'

/** Сторона договора: сам бренд или его агентство. */
const client = alias(advertisers, 'client')

/** Поля брони для календаря, списка и карточки — один набор везде. */
export const bookingFields = {
  id: bookings.id,
  date: bookings.date,
  time: bookings.time,
  status: bookings.status,
  amount: bookings.amount,
  campaignName: bookings.campaignName,
  comment: bookings.comment,
  file: bookings.file,
  createdBy: bookings.createdBy,
  formatId: bookings.formatId,
  formatName: placementFormats.name,
  color: placementFormats.color,
  managerId: bookings.managerId,
  managerName: users.name,
  advertiserId: bookings.advertiserId,
  contractId: bookings.contractId,
  advertiserName: advertisers.name,
  advertiserLogo: advertisers.logo,
  advertiserColor: advertisers.color,
  planImpressions: placementFormats.impressions,
  /** Факт публикации — «Стыковка»; null, пока не внесён. */
  fact: {
    outcome: bookingFacts.outcome,
    publishedAt: bookingFacts.publishedAt,
    link: bookingFacts.link,
    impressions: bookingFacts.impressions,
    planImpressions: bookingFacts.planImpressions,
    screenshot: bookingFacts.screenshot,
    comment: bookingFacts.comment,
    createdBy: bookingFacts.createdBy,
    materialApproved: bookingFacts.materialApproved,
    paymentCleared: bookingFacts.paymentCleared,
    conditionsMet: bookingFacts.conditionsMet,
  },
  /** Последняя версия показов: проверены ли они. */
  stat: statNow,
  /** Чей договор — по нему решаем, что показать. В браузер не уходит. */
  contractClientId: contracts.advertiserId,
  /** Кто отвечает за этого клиента — туда же. */
  clientManagerId,
  /** Чей договор, если он агентства; у своего договора бренда — null. */
  agencyName: sql<
    string | null
  >`case when ${client.kind} = 'agency' then ${client.name} end`,
  contractNumber: contracts.number,
  contractDiscount: contracts.discount,
  contractStart: contracts.startDate,
  contractEnd: contracts.endDate,
  contractFile: contracts.file,
  /** Заказ и его позиция; у одиночной брони пусто. */
  orderId: orders.id,
  orderNumber: orders.number,
  orderItemId: bookings.orderItemId,
  orderItemName: orderItems.name,
  /** Позиция — пакет: скидка договора не действует, доля бывает нулевой. */
  inPackage: sql<boolean>`${orderItems.packageId} is not null`,
}

/** Брони с присоединёнными форматом, менеджером, брендом и договором. */
export function bookingsQuery(where: SQL | undefined) {
  return getDb()
    .select(bookingFields)
    .from(bookings)
    .innerJoin(placementFormats, eq(placementFormats.id, bookings.formatId))
    .leftJoin(users, eq(users.id, bookings.managerId))
    .leftJoin(advertisers, eq(advertisers.id, bookings.advertiserId))
    .leftJoin(contracts, eq(contracts.id, bookings.contractId))
    .leftJoin(client, eq(client.id, contracts.advertiserId))
    .leftJoin(bookingFacts, eq(bookingFacts.bookingId, bookings.id))
    .leftJoin(orderItems, eq(orderItems.id, bookings.orderItemId))
    .leftJoin(orders, eq(orders.id, orderItems.orderId))
    .where(where)
}

type BookingRow = Awaited<ReturnType<typeof bookingsQuery>>[number]

/** Выплаты, версии материала и переносы — по запросу на все брони сразу. */
async function loadDetails(ids: string[]) {
  if (!ids.length) {
    return { payments: [], parts: [], materials: [], events: [], stats: [] }
  }
  const db = getDb()
  const [paid, materials, events, stats] = await Promise.all([
    db
      .select({
        id: paymentAllocations.id,
        paymentId: payments.id,
        bookingId: paymentAllocations.bookingId,
        amount: paymentAllocations.amount,
        total: payments.amount,
        paidAt: payments.paidAt,
        comment: payments.comment,
        createdBy: payments.createdBy,
      })
      .from(paymentAllocations)
      .innerJoin(payments, eq(payments.id, paymentAllocations.paymentId))
      .where(inArray(paymentAllocations.bookingId, ids))
      .orderBy(
        asc(payments.paidAt),
        asc(payments.seq),
        asc(paymentAllocations.id),
      ),
    db
      .select()
      .from(bookingMaterials)
      .where(inArray(bookingMaterials.bookingId, ids))
      .orderBy(desc(bookingMaterials.version)),
    db
      .select()
      .from(bookingEvents)
      .where(inArray(bookingEvents.bookingId, ids))
      .orderBy(desc(bookingEvents.createdAt)),
    statsOf(ids),
  ])
  const parts = await partsOf([...new Set(paid.map((p) => p.paymentId))])
  return { payments: paid, parts, materials, events, stats }
}

/**
 * Брони со всем, что показывает карточка: выплаты (оплачено — их сумма),
 * версии материала и переносы. Причины и поздние брони — внутренняя кухня
 * площадки: рекламодателю отдаём только сами переносы. Чужое и суммы агентства
 * скрываем здесь же: другого пути брони в кабинет нет.
 */
export async function withDetails<T extends BookingRow>(rows: T[]) {
  const user = await requireRight('bookings.read')
  const internal = isStaffRole(user.role)
  const [{ payments, parts, materials, events, stats }, advances, clearances] =
    await Promise.all([
      loadDetails(rows.map((r) => r.id)),
      advancesOf([
        ...new Set(rows.flatMap((r) => (r.contractId ? [r.contractId] : []))),
      ]),
      // Допуск — внутренний: для клиента его и не читаем.
      clearancesOf(
        internal
          ? rows.filter((r) => r.contractId && !r.fact).map((r) => r.id)
          : [],
      ),
    ])
  return rows.map((r) => {
    const own = payments
      .filter((p) => p.bookingId === r.id)
      .map((p) => ({
        id: p.id,
        paymentId: p.paymentId,
        amount: p.amount,
        total: p.total,
        parts: parts.filter((part) => part.paymentId === p.paymentId),
        paidAt: p.paidAt.toISOString(),
        comment: p.comment,
        createdBy: p.createdBy,
      }))
    const paid = own.reduce((sum, p) => sum + Number(p.amount), 0)
    const row = {
      ...r,
      payments: own,
      paid: paid.toFixed(2),
      /** Незачтённые деньги договора. */
      advance: advances.get(r.contractId ?? '') ?? '0',
      materials: materials
        .filter((m) => m.bookingId === r.id)
        .map((m) => ({
          id: m.id,
          version: m.version,
          file: m.file,
          text: m.text,
          status: m.status,
          reviewComment: m.reviewComment,
          reviewedBy: m.reviewedBy,
          reviewedAt: m.reviewedAt?.toISOString() ?? null,
          createdBy: m.createdBy,
          createdAt: m.createdAt.toISOString(),
        })),
      stats: stats
        .filter((s) => s.bookingId === r.id)
        .map((s) => ({
          id: s.id,
          version: s.version,
          value: s.value,
          measuredOn: s.measuredOn,
          source: s.source,
          status: s.status,
          reviewComment: s.reviewComment,
          reviewedBy: s.reviewedBy,
          reviewedAt: s.reviewedAt?.toISOString() ?? null,
          createdBy: s.createdBy,
          createdAt: s.createdAt.toISOString(),
          // Как в reviewStat: то же число могло перейти в версию коллеги.
          mine: stats.some(
            (own) =>
              own.createdById === user.id &&
              own.bookingId === s.bookingId &&
              own.value === s.value &&
              own.measuredOn === s.measuredOn &&
              own.source === s.source,
          ),
        })),
      events: visibleEvents(
        events
          .filter((e) => e.bookingId === r.id)
          .map((e) => ({
            id: e.id,
            kind: e.kind,
            fromDate: e.fromDate,
            fromTime: e.fromTime,
            toDate: e.toDate,
            toTime: e.toTime,
            late: e.late,
            reason: e.reason,
            note: e.note,
            createdBy: e.createdBy,
            createdAt: e.createdAt.toISOString(),
          })),
        internal,
      ),
      /** Финансовый допуск; null — факт внесён или договора нет. */
      clearance: clearances.get(r.id) ?? null,
      masked: false,
      moneyHidden: false,
    }
    return forViewer(row, user)
  })
}

/**
 * Брони за период — для недели или дня календаря. Рекламодателю чужие приходят
 * только как занятый слот формата: без бренда, кампании, менеджера и файлов.
 */
export async function bookingsBetween(from: string, to: string) {
  return withDetails(
    await bookingsQuery(between(bookings.date, from, to)).orderBy(
      asc(bookings.date),
      asc(bookings.time),
      asc(placementFormats.position),
    ),
  )
}

export type CalendarBooking = Awaited<
  ReturnType<typeof bookingsBetween>
>[number]

/** Список справа от календаря: клиенту — только его публикации. */
const listScope = async () =>
  visibleBookings(await requireRight('bookings.read'))

/** Публикации с `from` по `to` — день или неделя списка, целиком. */
export async function listedBookings(from: string, to: string) {
  const rows = await bookingsQuery(
    and(between(bookings.date, from, to), await listScope()),
  ).orderBy(
    asc(bookings.date),
    asc(bookings.time),
    asc(placementFormats.position),
    asc(bookings.id),
  )
  return { rows: await withDetails(rows), moreBefore: false, moreAfter: false }
}

const FEED_PAST = 30
const FEED_AHEAD = 40

/**
 * Лента «Все» вокруг сегодняшнего дня: `up` порций прошлого и `down` порций
 * с сегодня. Лишняя строка в запросе говорит, есть ли что грузить дальше.
 */
export async function feedBookings(today: string, up: number, down: number) {
  const scope = await listScope()
  const [past, ahead] = [up * FEED_PAST, down * FEED_AHEAD]
  const [before, after] = await Promise.all([
    bookingsQuery(and(lt(bookings.date, today), scope))
      .orderBy(
        desc(bookings.date),
        desc(bookings.time),
        desc(placementFormats.position),
        desc(bookings.id),
      )
      .limit(past + 1),
    bookingsQuery(and(gte(bookings.date, today), scope))
      .orderBy(
        asc(bookings.date),
        asc(bookings.time),
        asc(placementFormats.position),
        asc(bookings.id),
      )
      .limit(ahead + 1),
  ])
  return {
    rows: await withDetails([
      ...before.slice(0, past).reverse(),
      ...after.slice(0, ahead),
    ]),
    moreBefore: before.length > past,
    moreAfter: after.length > ahead,
  }
}

/** Менеджеры для брони — сотрудники площадки с активной учётной записью. */
export async function managerOptions() {
  await requireRight('bookings.status')
  // Вести бронь может только тот, кто вправе её менять: не наблюдатель.
  return getDb()
    .select({ id: users.id, name: users.name, role: users.role })
    .from(users)
    .where(and(eq(users.isActive, true), inArray(users.role, LEADS)))
    .orderBy(asc(users.name))
}
