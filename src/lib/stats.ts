import type { BadgeTone } from '@/components/ui/Badge'
import type { BookingFact } from './facts'

/** Решение по версии показов. */
export const STAT_STATUSES = ['pending', 'approved', 'returned'] as const
export type StatStatus = (typeof STAT_STATUSES)[number]
export const isStatStatus = (value: string): value is StatStatus =>
  (STAT_STATUSES as readonly string[]).includes(value)

/** Состояние внесённых показов; none — число есть, а версии для него нет. */
export const STAT_STATES = [...STAT_STATUSES, 'none'] as const
export type StatState = (typeof STAT_STATES)[number]
export const isStatState = (value: string): value is StatState =>
  (STAT_STATES as readonly string[]).includes(value)

export const STAT_STATE: Record<StatState, { label: string; tone: BadgeTone }> =
  {
    pending: { label: 'На проверке', tone: 'info' },
    approved: { label: 'Проверены', tone: 'success' },
    returned: { label: 'Возвращены', tone: 'danger' },
    none: { label: 'Не отправлены на проверку', tone: 'warning' },
  }

/** Последняя версия — то, что решает судьбу числа. */
export interface StatMark {
  id: string
  version: number
  value: number
  status: StatStatus
}

export interface StatVersion extends StatMark {
  /** День замера; null и пустой источник — внесли до этого правила. */
  measuredOn: string | null
  source: string
  reviewComment: string
  reviewedBy: string
  /** ISO-время решения. */
  reviewedAt: string | null
  createdBy: string
  createdAt: string
  /** Внёс тот, кто смотрит: свои показы не проверяют. */
  mine: boolean
}

type Measured = Pick<BookingFact, 'outcome' | 'impressions' | 'screenshot'>
type Counted = Pick<Measured, 'outcome' | 'impressions'>

/**
 * Проверены ли показы факта; null — показов нет. Версия другого числа не
 * считается: его могли поправить в обход проверки.
 */
export function statState(
  fact: Counted | null,
  stat: StatMark | null,
): StatState | null {
  if (fact?.outcome !== 'published' || fact.impressions === null) return null
  return stat?.value === fact.impressions ? stat.status : 'none'
}

/** Можно ли назвать число клиенту. */
export const reportable = (fact: Counted | null, stat: StatMark | null) =>
  statState(fact, stat) === 'approved'

/**
 * Факт для клиента: непроверенное число не отдаём, только говорим о нём. И
 * скриншот тоже: он — доказательство числа, и оно на нём видно.
 */
export const clientFact = <F extends Measured>(
  fact: F,
  stat: StatMark | null,
) =>
  statState(fact, stat) === null || reportable(fact, stat)
    ? fact
    : { ...fact, impressions: null, screenshot: null, unverified: true }
