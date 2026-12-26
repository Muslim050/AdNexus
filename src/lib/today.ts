import type { BadgeTone } from '@/components/ui/Badge'
import type { BookingStatus } from './bookings'
import { CLEARANCE, type Clearance } from './clearance'
import { plannedAt, type FactOutcome } from './facts'
import {
  MATERIAL_STATE,
  materialState,
  type MaterialVersion,
} from './materials'
import type { Right } from './roles'

/** На сколько дней вперёд «Рабочий день» показывает, что требует внимания. */
export const AHEAD_DAYS = 3

export interface AttentionReason {
  label: string
  tone: BadgeTone
  /** Кто это делает. */
  right: Right
}

interface Row {
  date: string
  time: string
  status: BookingStatus
  fact: { outcome: FactOutcome } | null
  materials: Pick<MaterialVersion, 'version' | 'status'>[]
  clearance: Pick<Clearance, 'state'> | null
}

/**
 * Что сделать по публикации. До выхода — принять заявку и довести материал
 * до согласования, без допуска — не выпускать; после — внести факт. С фактом
 * делать больше нечего.
 */
export function attentionReasons(row: Row, now: Date): AttentionReason[] {
  if (row.fact) return []
  if (plannedAt(row.date, row.time) <= now) {
    return [{ label: 'Факт не внесён', tone: 'danger', right: 'facts.write' }]
  }
  const reasons: AttentionReason[] = []
  if (row.status === 'sent') {
    reasons.push({
      label: 'Новая заявка',
      tone: 'info',
      right: 'bookings.status',
    })
  }
  if (row.clearance?.state === 'blocked') {
    // Знать об этом должен каждый, кто публикует, чей бы клиент ни был.
    reasons.push({ ...CLEARANCE.blocked, right: 'facts.read' })
  }
  const state = materialState(row.materials)
  if (state !== 'approved') {
    reasons.push({ ...MATERIAL_STATE[state], right: 'materials.review' })
  }
  return reasons
}
