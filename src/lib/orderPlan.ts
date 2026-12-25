import type { BadgeTone } from '@/components/ui/Badge'
import type { FactOutcome } from './facts'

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
  items: { id: string; amount: string }[]
  publications: {
    itemId: string
    date: string
    amount: string
    paid: string
    /** Внесённый факт; null — ещё не вышла или факт не внесли. */
    outcome: FactOutcome | null
  }[]
  services: { dueDate: string; done: boolean }[]
}

const sum = (values: number[]) =>
  values.reduce((s, v) => s + Math.round(v * 100), 0) / 100

/**
 * Состояние заказа. В базе его нет: считается по фактам публикаций и отметкам
 * услуг. Оплату вносят по публикациям, поэтому позиции без публикаций —
 * отдельной суммой: поступлений по ним пока нет.
 */
export function orderSummary(
  { items, publications, services }: OrderParts,
  today: string,
) {
  const released = publications.filter((p) => p.outcome === 'published').length
  const missed = publications.filter((p) => p.outcome === 'missed').length
  const done = services.filter((s) => s.done).length
  const waiting = [
    ...publications.filter((p) => !p.outcome).map((p) => p.date),
    ...services.filter((s) => !s.done).map((s) => s.dueDate),
  ].sort()

  const state: OrderState = waiting.length
    ? released + missed + done > 0
      ? 'running'
      : 'planned'
    : missed > 0
      ? 'missed'
      : 'completed'

  // Впереди ничего нет, а не всё сделано — показываем самое давнее.
  const next = waiting.find((d) => d >= today) ?? waiting[0] ?? null
  const withSlots = new Set(publications.map((p) => p.itemId))
  return {
    state,
    released,
    missed,
    publications: publications.length,
    done,
    services: services.length,
    nextDate: next,
    overdue: next !== null && next < today,
    total: sum(items.map((i) => Number(i.amount))),
    /** Сумма позиций без публикаций: внести по ним оплату пока некуда. */
    servicesAmount: sum(
      items.filter((i) => !withSlots.has(i.id)).map((i) => Number(i.amount)),
    ),
    paid: sum(publications.map((p) => Number(p.paid))),
    /** Переплата одной публикации не гасит долг другой. */
    left: sum(
      publications.map((p) => Math.max(0, Number(p.amount) - Number(p.paid))),
    ),
  }
}

export type OrderSummary = ReturnType<typeof orderSummary>
