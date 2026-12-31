import 'server-only'
import { desc, eq, sql } from 'drizzle-orm'
import { getDb } from '@/db'
import { orderCosts, orderItems, orders } from '@/db/schema'
import { requireRight } from '@/lib/auth'
import { isUuid } from '@/lib/packages'

/** Прямые затраты заказа или всех заказов договора, новые сверху. */
export async function costsOf(
  target: { orderId: string } | { contractId: string },
) {
  await requireRight('costs.read')
  const [column, id] =
    'orderId' in target
      ? [orders.id, target.orderId]
      : [orders.contractId, target.contractId]
  if (!isUuid(id)) return []
  const rows = await getDb()
    .select({
      id: orderCosts.id,
      orderId: orderCosts.orderId,
      orderNumber: orders.number,
      itemId: orderCosts.orderItemId,
      itemName: orderItems.name,
      category: orderCosts.category,
      amount: orderCosts.amount,
      spentOn: orderCosts.spentOn,
      supplier: orderCosts.supplier,
      basis: orderCosts.basis,
      file: orderCosts.file,
      createdBy: orderCosts.createdBy,
      approvedBy: orderCosts.approvedBy,
      approvedAt: orderCosts.approvedAt,
    })
    .from(orderCosts)
    .innerJoin(orders, eq(orders.id, orderCosts.orderId))
    .leftJoin(orderItems, eq(orderItems.id, orderCosts.orderItemId))
    .where(eq(column, id))
    .orderBy(
      desc(orderCosts.spentOn),
      desc(orderCosts.createdAt),
      desc(orderCosts.id),
    )
  return rows.map((r) => ({
    ...r,
    approvedAt: r.approvedAt?.toISOString() ?? null,
  }))
}

export type CostRow = Awaited<ReturnType<typeof costsOf>>[number]

/** Прямые затраты всех заказов; `pending` — из них ещё не подтверждены. */
export async function costsTotal() {
  await requireRight('costs.read')
  const [row] = await getDb()
    .select({
      total: sql<string>`coalesce(sum(${orderCosts.amount}), 0)`,
      pending: sql<string>`coalesce(sum(${orderCosts.amount}) filter (where ${orderCosts.approvedAt} is null), 0)`,
    })
    .from(orderCosts)
  return { total: Number(row?.total ?? 0), pending: Number(row?.pending ?? 0) }
}

/**
 * Затраты, которые удалились бы вместе с позициями `scope` заказа: записанные на
 * них самих, а если других позиций не остаётся — и на весь заказ.
 */
export const costsOn = (orderId: string, scope: unknown) => sql`
  select 1 from order_costs c where c.order_id = ${orderId}::uuid and (
    c.order_item_id in (${scope}) or not exists (
      select 1 from order_items i
      where i.order_id = c.order_id and i.id not in (${scope})
    ))`
