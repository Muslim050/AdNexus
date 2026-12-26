import { sumMoney } from './orderPlan'

/** На что ушли деньги. Код лежит в базе, подпись — на экране. */
export const COST_CATEGORIES = {
  production: 'Производство материалов',
  placement: 'Размещение на чужой площадке',
  contractor: 'Услуги подрядчика',
  other: 'Прочее',
} as const
export type CostCategory = keyof typeof COST_CATEGORIES

export const isCostCategory = (value: string): value is CostCategory =>
  Object.hasOwn(COST_CATEGORIES, value)

/** «На весь заказ» в списке позиций формы. */
export const WHOLE_ORDER = 'order'

interface Cost {
  orderId: string
  amount: string
  approvedAt: string | null
}

/**
 * Начислено минус затраты — по заказам, где затраты внесены. Заказ без записей
 * не считаем бесплатным: его только называем. null — записей нет вовсе.
 *
 * Это не признанная выручка: её методика не утверждена.
 */
export function costResult(
  orders: { id: string; total: number }[],
  costs: Cost[],
) {
  if (!costs.length) return null
  const known = new Set(costs.map((c) => c.orderId))
  const counted = orders.filter((o) => known.has(o.id))
  const charged = sumMoney(counted.map((o) => o.total))
  const spent = sumMoney(costs.map((c) => Number(c.amount)))
  return {
    charged,
    spent,
    /** Из затрат: ещё не подтверждены. */
    pending: sumMoney(
      costs.filter((c) => !c.approvedAt).map((c) => Number(c.amount)),
    ),
    result: sumMoney([charged, -spent]),
    /** Заказов без единой затраты: в итог не вошли. */
    unknown: orders.length - counted.length,
  }
}
