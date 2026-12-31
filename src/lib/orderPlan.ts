import type { BadgeTone } from '@/components/ui/Badge'
import type { FactOutcome } from './facts'
import { daysLate } from './week'

/* ------------------------- запреты на публикации ------------------------- */

/**
 * Что у публикации заказа не меняют: из этого сложилась цена её позиции.
 * Снимают и меняют позицию целиком, в карточке заказа.
 */
interface OrderTerms {
  formatId: string
  advertiserId: string | null
  contractId: string | null
  campaignName: string
  amount: string
}

const TERM_REFUSAL: Record<keyof OrderTerms, string> = {
  formatId: 'Формат публикации из заказа не меняется',
  advertiserId: 'Рекламодатель публикации из заказа не меняется',
  contractId: 'Договор публикации из заказа не меняется',
  campaignName: 'Кампания у всего заказа одна',
  amount: 'Сумма публикации из заказа не меняется: разошлась бы цена позиции',
}

/**
 * Ошибки, если форма прислала для публикации заказа другие условия. Поля, которых в
 * форме нет (`null`), не проверяем: останутся прежними.
 */
export function termErrors(
  current: OrderTerms,
  sent: (key: keyof OrderTerms) => string | null,
) {
  const errors: Record<string, string> = {}
  for (const key of Object.keys(TERM_REFUSAL) as (keyof OrderTerms)[]) {
    const value = sent(key)
    if (value === null) continue
    const same =
      key === 'amount'
        ? Number(value.replace(/\s/g, '').replace(',', '.')) ===
          Number(current.amount)
        : value.trim() === (current[key] ?? '')
    if (!same) errors[key] = TERM_REFUSAL[key]
  }
  return errors
}

/* ----------------------------- статус заказа ----------------------------- */

export type OrderState = 'planned' | 'running' | 'missed' | 'completed'

export const ORDER_STATE: Record<
  OrderState,
  { label: string; tone: BadgeTone }
> = {
  planned: { label: 'Запланирован', tone: 'muted' },
  running: { label: 'В работе', tone: 'info' },
  missed: { label: 'Не всё вышло', tone: 'danger' },
  completed: { label: 'Выполнен', tone: 'success' },
}

interface OrderParts {
  /** paid — зачтено на саму позицию: у той, где нет публикаций. */
  items: { id: string; amount: string; paid: string }[]
  publications: {
    itemId: string
    date: string
    amount: string
    paid: string
    /** Внесённый факт; null — ещё не вышла или факт не внесли. */
    outcome: FactOutcome | null
  }[]
  services: {
    dueDate: string
    done: boolean
    /** Показ с периодом: он кончается сам, и прошедший день — не срыв срока. */
    isBanner?: boolean
  }[]
  /** «Оплатить до» заказа. */
  paymentDue: string | null
}

/** Сумма денег без ошибок округления: складываем тийины. */
export const sumMoney = (values: number[]) =>
  values.reduce((s, v) => s + Math.round(v * 100), 0) / 100

/**
 * Состояние заказа. В базе его нет: считается по фактам публикаций и отметкам
 * услуг. Деньги — по публикациям, а у позиций без публикаций — по самой позиции.
 */
export function orderSummary(
  { items, publications, services, paymentDue }: OrderParts,
  today: string,
) {
  const released = publications.filter((p) => p.outcome === 'published').length
  const missed = publications.filter((p) => p.outcome === 'missed').length
  const done = services.filter((s) => s.done).length
  const isEnded = (s: OrderParts['services'][number]) =>
    !s.done && !!s.isBanner && s.dueDate < today
  /** Показы кончились, а «Выполнено» ещё не отметили. */
  const ended = services.filter(isEnded).length
  const waiting = [
    ...publications.filter((p) => !p.outcome).map((p) => p.date),
    ...services.filter((s) => !s.done && !isEnded(s)).map((s) => s.dueDate),
  ].sort()

  const state: OrderState =
    waiting.length + ended
      ? released + missed + done > 0
        ? 'running'
        : 'planned'
      : missed > 0
        ? 'missed'
        : 'completed'

  // Впереди ничего нет, а не всё сделано — показываем самое давнее.
  const next = waiting.find((d) => d >= today) ?? waiting[0] ?? null
  const withSlots = new Set(publications.map((p) => p.itemId))
  const separate = items.filter((i) => !withSlots.has(i.id))
  const charged = [...publications, ...separate]
  /** Переплата одной строки не гасит долг другой. */
  const leftOf = (rows: { amount: string; paid: string }[]) =>
    sumMoney(rows.map((c) => Math.max(0, Number(c.amount) - Number(c.paid))))
  // За невышедшую публикацию не торопим, хотя в остатке она есть.
  const late = daysLate(paymentDue, today)
    ? leftOf([
        ...publications.filter((p) => p.outcome !== 'missed'),
        ...separate,
      ])
    : 0
  return {
    state,
    released,
    missed,
    publications: publications.length,
    done,
    services: services.length,
    nextDate: next,
    ended,
    overdue: next !== null && next < today,
    total: sumMoney(items.map((i) => Number(i.amount))),
    /** Сумма позиций без публикаций. */
    servicesAmount: sumMoney(separate.map((i) => Number(i.amount))),
    paid: sumMoney(charged.map((c) => Number(c.paid))),
    left: leftOf(charged),
    /** Просроченный остаток и на сколько дней. */
    late,
    lateDays: late > 0 ? daysLate(paymentDue, today) : 0,
  }
}

export type OrderSummary = ReturnType<typeof orderSummary>

/** Оплата заказа. Просроченный остаток — красным, что бы ни было оплачено. */
export function paymentState(
  s: Pick<OrderSummary, 'total' | 'paid' | 'left' | 'late'>,
): { label: string; tone: BadgeTone } {
  if (s.total === 0) return { label: 'Без суммы', tone: 'muted' }
  // По остатку, а не `paid >= total`: переплата одной строки долг другой не гасит.
  if (s.left === 0) return { label: 'Оплачен', tone: 'success' }
  return {
    label: s.paid > 0 ? 'Частично оплачен' : 'Не оплачен',
    tone: s.late > 0 ? 'danger' : 'warning',
  }
}

/* ----------------------------- фильтр реестра ---------------------------- */

/** «Исполнено» — всё вышло и сделано, остальное ещё в работе. */
export const PLAN_FILTERS = [
  { value: 'all', label: 'Все' },
  { value: 'open', label: 'В работе' },
  { value: 'done', label: 'Исполнено' },
] as const
export type PlanFilter = (typeof PLAN_FILTERS)[number]['value']

/** Фильтр из адреса; незнакомый — «Все». */
export const planFilter = (value: string): PlanFilter =>
  PLAN_FILTERS.find((f) => f.value === value)?.value ?? 'all'

/** Зачёты этих позиций: вернутся в аванс, если их снять. */
export function moneyOf<
  P extends { bookingId: string | null; itemId: string | null },
>(
  payments: { parts: P[] }[],
  items: { id: string; slots: { id: string }[] }[],
): P[] {
  const ids = new Set(items.flatMap((i) => [i.id, ...i.slots.map((s) => s.id)]))
  return payments
    .flatMap((p) => p.parts)
    .filter((p) => ids.has(p.bookingId ?? p.itemId ?? ''))
}
