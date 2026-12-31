import 'server-only'
import { and, count, desc, eq, ilike, or, sql, type SQL } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { getDb } from '@/db'
import {
  advertisers,
  bookings,
  clientReports,
  contracts,
  orderItems,
  orderServices,
  orders,
} from '@/db/schema'
import { requireRight } from '@/lib/auth'
import {
  MAX_REPORT_ROWS,
  buildReport,
  hideDeal,
  reportState,
  reportSubject,
  type ReportData,
  type ReportSource,
} from '@/lib/clientReport'
import { formatPeriod } from '@/lib/dates'
import { isUuid } from '@/lib/packages'
import { can } from '@/lib/roles'
import { isReportKey, reportHref } from '@/lib/reportLink'
import { bookingsQuery } from './bookings'
import { ownContract } from './clientScope'
import { itemPaidSql, paidSql } from './payments'

/** Отчёт по заказу или по всему договору. */
export type ReportTarget = { contractId: string } | { orderId: string }

/** Из чего собирают снимок. Доступ проверяет действие. */
export async function reportSource(
  target: ReportTarget,
): Promise<ReportSource> {
  const byOrder = 'orderId' in target
  const [slots, paid, services] = await Promise.all([
    bookingsQuery(
      byOrder
        ? eq(orders.id, target.orderId)
        : eq(bookings.contractId, target.contractId),
    ),
    getDb()
      .select({ id: bookings.id, paid: paidSql })
      .from(bookings)
      .where(
        byOrder
          ? sql`exists (select 1 from order_items i where i.id = bookings.order_item_id and i.order_id = ${target.orderId}::uuid)`
          : eq(bookings.contractId, target.contractId),
      ),
    getDb()
      .select({
        itemId: orderItems.id,
        name: orderServices.name,
        brand: advertisers.name,
        pack: sql<string>`case when ${orderItems.packageId} is null then '' else ${orderItems.name} end`,
        quantity: orderServices.quantity,
        unit: orderServices.unit,
        dueDate: orderServices.dueDate,
        startDate: orderServices.startDate,
        done: sql<boolean>`${orderServices.doneAt} is not null`,
        amount: orderItems.amount,
        paid: itemPaidSql,
        hasSlots: sql<boolean>`exists (select 1 from bookings b where b.order_item_id = order_items.id)`,
      })
      .from(orderServices)
      .innerJoin(orderItems, eq(orderItems.id, orderServices.orderItemId))
      .innerJoin(orders, eq(orders.id, orderItems.orderId))
      .innerJoin(advertisers, eq(advertisers.id, orders.advertiserId))
      .where(
        byOrder
          ? eq(orders.id, target.orderId)
          : eq(orders.contractId, target.contractId),
      )
      .orderBy(orders.number, orderServices.position, orderServices.id),
  ])
  const paidOf = new Map(paid.map((p) => [p.id, p.paid]))
  return {
    publications: slots.map((s) => ({
      name: s.formatName,
      brand: s.advertiserName ?? '',
      campaign: s.campaignName,
      date: s.date,
      time: s.time,
      status: s.status,
      amount: s.amount,
      paid: paidOf.get(s.id) ?? '0',
      planImpressions: s.planImpressions,
      fact: s.fact,
      stat: s.stat,
    })),
    services,
  }
}

/** Шапка отчёта и его договор; null — такого нет. Доступ проверяют до вызова. */
export async function reportHead(target: ReportTarget) {
  // Сторона договора: сам бренд или его агентство.
  const client = alias(advertisers, 'client')
  const party = { clientKind: client.kind, clientName: client.name }
  const [found] =
    'orderId' in target
      ? await getDb()
          .select({
            contractId: orders.contractId,
            contract: contracts.number,
            order: orders.number,
            campaign: orders.campaignName,
            advertiser: advertisers.name,
            ...party,
          })
          .from(orders)
          .innerJoin(contracts, eq(contracts.id, orders.contractId))
          .innerJoin(client, eq(client.id, contracts.advertiserId))
          .innerJoin(advertisers, eq(advertisers.id, orders.advertiserId))
          .where(eq(orders.id, target.orderId))
      : await getDb()
          .select({
            contractId: contracts.id,
            contract: contracts.number,
            order: sql<null>`null`,
            campaign: contracts.campaignName,
            advertiser: client.name,
            ...party,
          })
          .from(contracts)
          .innerJoin(client, eq(client.id, contracts.advertiserId))
          .where(eq(contracts.id, target.contractId))
  if (!found) return null
  const { contractId, clientKind, clientName, ...report } = found
  const viaAgency = clientKind === 'agency'
  const byOrder = 'orderId' in target
  return {
    contractId,
    report: {
      ...report,
      ...(viaAgency && byOrder ? { agency: clientName } : {}),
      withBrands: viaAgency && !byOrder,
    },
  }
}

/** Старые заказы в список не берём: по прямой ссылке они открываются. */
const MAX_ORDERS = 300

const ordersQuery = (where: SQL | undefined) =>
  getDb()
    .select({
      id: orders.id,
      number: sql<number | null>`${orders.number}`,
      brand: advertisers.name,
      campaign: orders.campaignName,
      /** Первый выход: без номера два заказа одной кампании различает дата. */
      from: sql<string | null>`(
        select min(b.date)::text from bookings b
        join order_items i on i.id = b.order_item_id
        where i.order_id = ${orders.id})`,
    })
    .from(orders)
    .innerJoin(advertisers, eq(advertisers.id, orders.advertiserId))
    .where(where)
    .orderBy(desc(orders.number))
    .limit(MAX_ORDERS)

export type ReportOrder = Awaited<ReturnType<typeof ordersQuery>>[number]

export type Preview =
  | { state: 'ready'; data: ReportData }
  | { state: 'empty' }
  | { state: 'long'; rows: number }

/**
 * Предпросмотр: заказы на выбор, новые сверху, и отчёт по выбранному — тот же,
 * что получит клиент по ссылке. Без выбора — самый новый заказ. order: null —
 * заказа нет или он чужой. Кому видны суммы, получает их всегда, показ решает
 * экран; остальным сервер не отдаёт ни их, ни номер заказа с договором.
 */
export async function reportPreview(asked: string) {
  const user = await requireRight('reports.preview')
  const deals = can(user, 'money.read')
  const own = ownContract(orders.contractId, user, 'reports.preview')
  const found = async (where: SQL | undefined) => {
    const rows = await ordersQuery(where)
    return deals ? rows : rows.map((o) => ({ ...o, number: null }))
  }
  const options = await found(own)
  const id = asked.toLowerCase()
  const order = !id
    ? options.at(0)
    : (options.find((o) => o.id === id) ??
      (isUuid(id)
        ? (await found(and(eq(orders.id, id), own))).at(0)
        : undefined))
  if (!order) return { options, order: null, preview: null }

  const target = { orderId: order.id }
  const [head, source] = await Promise.all([
    reportHead(target),
    reportSource(target),
  ])
  // Заказ отменили между запросами.
  if (!head) return { options, order: null, preview: null }
  const data = buildReport(
    { ...head.report, from: null, to: null, note: '', withMoney: true },
    source,
    new Date(),
  )
  const rows = data.publications.length + data.services.length
  const preview: Preview = !rows
    ? { state: 'empty' }
    : rows > MAX_REPORT_ROWS
      ? { state: 'long', rows }
      : { state: 'ready', data: deals ? data : hideDeal(data) }
  return { options, order, preview }
}

/** Отчёты с клиентом — другой стороной договора. Новые сверху. */
const reportsQuery = (where: SQL | undefined) =>
  getDb()
    .select({
      id: clientReports.id,
      version: clientReports.version,
      // Весь снимок не тянем: в нём сотни строк.
      contract: sql<string>`${clientReports.data}->>'contract'`,
      order: sql<number | null>`(${clientReports.data}->>'order')::int`,
      from: sql<string | null>`${clientReports.data}->>'from'`,
      to: sql<string | null>`${clientReports.data}->>'to'`,
      final: sql<boolean>`(${clientReports.data}->>'final')::boolean`,
      withMoney: sql<boolean>`${clientReports.data} ? 'money'`,
      createdBy: clientReports.createdBy,
      createdAt: clientReports.createdAt,
      expiresAt: clientReports.expiresAt,
      revokedAt: clientReports.revokedAt,
      revokedBy: clientReports.revokedBy,
      contractId: clientReports.contractId,
      orderId: clientReports.orderId,
      clientName: advertisers.name,
    })
    .from(clientReports)
    .innerJoin(contracts, eq(contracts.id, clientReports.contractId))
    .innerJoin(advertisers, eq(advertisers.id, contracts.advertiserId))
    .where(where)
    .orderBy(desc(clientReports.createdAt), desc(clientReports.id))

type FoundReport = Awaited<ReturnType<typeof reportsQuery>>[number]

function reportRow(r: FoundReport, now: Date) {
  return {
    id: r.id,
    version: r.version,
    href: reportHref(r.id),
    subject: reportSubject(r),
    period: r.from || r.to ? formatPeriod(r.from, r.to) : '',
    final: r.final,
    withMoney: r.withMoney,
    state: reportState(r, now),
    createdBy: r.createdBy,
    createdAt: r.createdAt.toISOString(),
    expiresAt: r.expiresAt.toISOString(),
    revokedBy: r.revokedBy,
    contractId: r.contractId,
    /** Заказ отменили — null, отчёт остаётся у договора. */
    orderId: r.orderId,
    clientName: r.clientName,
  }
}

export type ReportRow = ReturnType<typeof reportRow>

/** Отчёты договора (вместе с отчётами его заказов) или одного заказа. */
export async function reportsOf(target: ReportTarget): Promise<ReportRow[]> {
  const user = await requireRight('reports.read')
  const where =
    'orderId' in target
      ? eq(clientReports.orderId, target.orderId)
      : eq(clientReports.contractId, target.contractId)
  // По ссылке на отчёт видны суммы: чужому не показываем и её.
  const rows = await reportsQuery(
    and(where, ownContract(clientReports.contractId, user)),
  )
  const now = new Date()
  return rows.map((r) => reportRow(r, now))
}

export const REPORTS_PAGE_SIZE = 30

/** Раздел «Отчёты»: по всем клиентам, до которых достаёт право. */
export async function listReports({
  q,
  page: asked,
}: {
  q?: string
  page: number
}): Promise<{ rows: ReportRow[]; total: number; page: number }> {
  const user = await requireRight('reports.read')
  // В списке номера пишутся со знаком «№» — ищем и так.
  const text = q?.replace(/^№\s*/, '')
  const like = text && `%${text.replace(/[\\%_]/g, '\\$&')}%`
  const where = and(
    ownContract(clientReports.contractId, user),
    like
      ? or(
          // «№ 12» и «12» — номер заказа целиком, а не всё, где есть 12.
          sql`${clientReports.data}->>'order' = ${text}`,
          ilike(advertisers.name, like),
          ilike(contracts.number, like),
          // Договор могли перенумеровать, а в строке — номер из снимка.
          sql`${clientReports.data}->>'contract' ilike ${like}`,
        )
      : undefined,
  )
  const [found, [counted]] = await Promise.all([
    reportsQuery(where)
      .limit(REPORTS_PAGE_SIZE)
      .offset((asked - 1) * REPORTS_PAGE_SIZE),
    getDb()
      .select({ n: count() })
      .from(clientReports)
      .innerJoin(contracts, eq(contracts.id, clientReports.contractId))
      .innerJoin(advertisers, eq(advertisers.id, contracts.advertiserId))
      .where(where),
  ])
  const total = counted?.n ?? 0
  const last = Math.max(1, Math.ceil(total / REPORTS_PAGE_SIZE))
  if (!found.length && asked > last) return listReports({ q, page: last })
  const now = new Date()
  return { rows: found.map((r) => reportRow(r, now)), total, page: asked }
}

/**
 * Отчёт по ссылке — без входа. null — ключ не тот, срок вышел или ссылку
 * отозвали: снаружи разницы не видно.
 */
export async function publicReport(id: string, key: string) {
  if (!isUuid(id) || !isReportKey(id, key)) return null
  const [report] = await getDb()
    .select({
      version: clientReports.version,
      data: clientReports.data,
      expiresAt: clientReports.expiresAt,
      revokedAt: clientReports.revokedAt,
    })
    .from(clientReports)
    .where(eq(clientReports.id, id))
  if (!report || reportState(report, new Date()) !== 'live') return null
  return { version: report.version, data: report.data }
}

/** Скриншот стоит в отчёте клиенту — удалять его нельзя. */
export async function isInReport(pathname: string) {
  const [found] = await getDb()
    .select({ id: clientReports.id })
    .from(clientReports)
    .where(
      sql`${clientReports.data}->'publications' @> ${JSON.stringify([{ screenshot: { pathname } }])}::jsonb`,
    )
    .limit(1)
  return !!found
}
