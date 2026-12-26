import type { BadgeTone } from '@/components/ui/Badge'
import { formatDay } from './dates'
import type { FactOutcome } from './facts'
import { formatSum } from './forms'

/** Можно ли выпускать публикацию: да, нет или да — по разрешению директора. */
export type ClearanceState = 'cleared' | 'permitted' | 'blocked'

export interface Clearance {
  state: ClearanceState
  /** Просрочено по договору. */
  late: number
  /** Сколько должно быть зачтено до выхода; у пакета — за весь пакет. */
  need: number
  /** Сколько из этого зачтено. */
  prepaid: number
  /** До какого планового дня разрешён выход при просрочке. */
  until: string | null
}

export const CLEARANCE: Record<
  ClearanceState,
  { label: string; tone: BadgeTone }
> = {
  cleared: { label: 'Есть допуск', tone: 'success' },
  permitted: { label: 'По разрешению', tone: 'warning' },
  blocked: { label: 'Нет допуска', tone: 'danger' },
}

/** Отказ перенести срок оплаты договора или заказа. */
export const DUE_KEPT =
  'По договору просрочена оплата: срок может изменить директор или администратор'

/**
 * Отказ убрать просроченную публикацию из долга: сменить условия, снять,
 * отметить невышедшей. Иначе допуск вернулся бы без оплаты.
 */
export const lateKept = (what: string) =>
  `Оплата просрочена: ${what} может директор или администратор`

/**
 * Отказ снять бронь или позицию, пока по договору есть просрочка: сама она долг
 * или с неё ушли бы в аванс деньги, которыми этот долг закроют.
 */
export const removalKept = (what: string) =>
  `По договору просрочена оплата: ${what} может директор или администратор`

/** То же для тех, кому о деньгах клиента не говорим. */
export const MISS_KEPT =
  'Отметить «Не вышла» здесь может только директор или администратор. Обратитесь к ним'

/** Просрочку снимает разрешение, невнесённую предоплату — ничего. */
export function clearanceOf(c: Omit<Clearance, 'state'>): Clearance {
  const paid = c.prepaid >= c.need
  if (!paid || (c.late > 0 && !c.until)) return { ...c, state: 'blocked' }
  return { ...c, state: c.late > 0 ? 'permitted' : 'cleared' }
}

/**
 * Метка договора. Предоплата у каждой публикации своя, поэтому «Есть допуск» —
 * только когда её хватает всем, кто ещё не вышел.
 */
export const contractBadge = (c: {
  late: number
  until: string | null
  /** Публикаций впереди без нужной предоплаты. */
  unpaid: number
}): { label: string; tone: BadgeTone } => {
  const { state } = clearanceOf({ ...c, need: 0, prepaid: 0 })
  return state !== 'blocked' && c.unpaid > 0
    ? { label: 'Не хватает предоплаты', tone: 'danger' }
    : CLEARANCE[state]
}

/** Почему допуска нет или на чём он держится. Кому суммы не видны — пусто. */
export function clearanceNotes(c: Clearance): string[] {
  const notes: string[] = []
  if (c.late > 0) {
    notes.push(
      `По договору просрочено ${formatSum(c.late)}${c.until ? `, выход разрешён до ${formatDay(c.until)}` : ''}`,
    )
  }
  if (c.prepaid < c.need) {
    notes.push(
      `Предоплата: зачтено ${formatSum(c.prepaid)} из ${formatSum(c.need)}`,
    )
  }
  return notes
}

/** Без сумм и причин: разрешение тоже выдаёт, что по договору есть долг. */
export const withoutTerms = (c: Clearance | null): Clearance | null =>
  c && {
    state: c.state === 'blocked' ? 'blocked' : 'cleared',
    late: 0,
    need: 0,
    prepaid: 0,
    until: null,
  }

/**
 * Проверять ли допуск, записывая факт. Невышедшую не проверяем, а у фактов,
 * внесённых до этого правила, отметка остаётся пустой — их итог не меняем.
 */
export const checksClearance = (
  outcome: FactOutcome,
  previous:
    { outcome: FactOutcome; paymentCleared: boolean | null } | null | undefined,
) =>
  outcome === 'published' &&
  !(previous?.outcome === 'published' && previous.paymentCleared === null)
