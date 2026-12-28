import 'server-only'
import { and, desc, eq, sql, type SQL } from 'drizzle-orm'
import { getDb } from '@/db'
import {
  advertisers,
  bookings,
  clientReports,
  orderItems,
  orderServices,
  orders,
} from '@/db/schema'
import { requireRight } from '@/lib/auth'
import {
  reportState,
  reportSubject,
  type ReportSource,
} from '@/lib/clientReport'
import { formatPeriod } from '@/lib/dates'
import { isUuid } from '@/lib/packages'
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

/** Отчёты договора (вместе с отчётами его заказов) или одного заказа. */
export async function reportsOf(target: ReportTarget) {
  const user = await requireRight('reports.read')
  const where: SQL =
    'orderId' in target
      ? eq(clientReports.orderId, target.orderId)
      : eq(clientReports.contractId, target.contractId)
  const rows = await getDb()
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
    })
    .from(clientReports)
    // По ссылке на отчёт видны суммы: чужому не показываем и её.
    .where(and(where, ownContract(clientReports.contractId, user)))
    .orderBy(desc(clientReports.createdAt), desc(clientReports.id))
  const now = new Date()
  return rows.map((r) => ({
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
  }))
}

export type ReportRow = Awaited<ReturnType<typeof reportsOf>>[number]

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
