import type { AttachedFile } from './files'
import { sumMoney } from './orderPlan'

/** Деньги договора, клиента или всей сводки. */
export interface Totals {
  /** Начислено: все публикации и услуги, вместе с заявками. */
  total: number
  /** Из них заявки «Отправлен» — площадка их ещё не приняла. */
  requests: number
  /** Зачтено на публикации и услуги. */
  paid: number
  /** Осталось по каждой строке: переплата одной не гасит долг другой. */
  left: number
  /** Поступило, но ещё не зачтено. Долг не уменьшает. */
  advance: number
  /** Из остатка: срок прошёл. Без заявок и невышедших публикаций. */
  late: number
  /** Самая давняя просрочка в днях; 0 — просрочки нет. */
  lateDays: number
  /** Из остатка: срок не задан. Без заявок и невышедших публикаций. */
  undated: number
}

const KEYS = [
  'total',
  'requests',
  'paid',
  'left',
  'advance',
  'late',
  'undated',
] as const

export const addTotals = (rows: Totals[]): Totals => ({
  ...(Object.fromEntries(
    KEYS.map((key) => [key, sumMoney(rows.map((r) => r[key]))]),
  ) as Record<(typeof KEYS)[number], number>),
  lateDays: Math.max(0, ...rows.map((r) => r.lateDays)),
})

export interface ContractRow extends Totals {
  /** null — брони без договора. */
  contractId: string | null
  /** Договор агентства: бренды в нём чужие. */
  isAgency: boolean
  /** Бренды с деньгами по договору агентства, через запятую. */
  brands: string
  number: string | null
  campaignName: string
  paymentDate: string | null
  advertiserId: string | null
  advertiserName: string | null
  advertiserLogo: AttachedFile | null
  advertiserColor: string | null
}

/** Договоры — по клиентам, в том порядке, в каком пришли. */
export function groupByClient(rows: ContractRow[]) {
  const clients = new Map<string | null, ContractRow[]>()
  for (const row of rows) {
    const own = clients.get(row.advertiserId)
    if (own) own.push(row)
    else clients.set(row.advertiserId, [row])
  }
  return [...clients.values()].map((contracts) => ({
    id: contracts[0].advertiserId,
    name: contracts[0].advertiserName,
    isAgency: contracts[0].isAgency,
    logo: contracts[0].advertiserLogo,
    color: contracts[0].advertiserColor,
    totals: addTotals(contracts),
    contracts,
  }))
}
