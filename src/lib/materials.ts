import type { BadgeTone } from '@/components/ui/Badge'
import { plannedAt, type FactOutcome } from './facts'
import type { AttachedFile } from './files'
import { changeDenied, type Viewer } from './visibility'

/** Решение по версии материала. */
export const MATERIAL_STATUSES = ['pending', 'approved', 'returned'] as const
export type MaterialStatus = (typeof MATERIAL_STATUSES)[number]
export const isMaterialStatus = (value: string): value is MaterialStatus =>
  (MATERIAL_STATUSES as readonly string[]).includes(value)

/** Состояние материала у брони: статус последней версии или «нет». */
export type MaterialState = MaterialStatus | 'none'

export const MATERIAL_STATE: Record<
  MaterialState,
  { label: string; tone: BadgeTone }
> = {
  none: { label: 'Нет материала', tone: 'warning' },
  pending: { label: 'На согласовании', tone: 'info' },
  approved: { label: 'Согласован', tone: 'success' },
  returned: { label: 'На доработке', tone: 'danger' },
}

export interface MaterialVersion {
  id: string
  version: number
  /** null — версия текстом. */
  file: AttachedFile | null
  /** Текст или ссылка; пусто — версия файлом. */
  text: string
  status: MaterialStatus
  reviewComment: string
  reviewedBy: string
  /** ISO-время решения. */
  reviewedAt: string | null
  createdBy: string
  createdAt: string
}

/** Самый длинный материал текстом. */
export const MAX_MATERIAL_TEXT = 4000

type Versioned = Pick<MaterialVersion, 'version' | 'status'>

/** Последняя версия: только её согласование и считается. */
export const latestMaterial = <T extends Versioned>(versions: readonly T[]) =>
  versions.reduce<T | null>(
    (last, v) => (!last || v.version > last.version ? v : last),
    null,
  )

export const materialState = (versions: readonly Versioned[]): MaterialState =>
  latestMaterial(versions)?.status ?? 'none'

/** Публикация вышла — материал больше не меняем. */
export const materialLocked = (
  fact: { outcome: FactOutcome } | null | undefined,
) => fact?.outcome === 'published'

/**
 * Почему материал загрузить нельзя, null — можно. Менеджер — только своим
 * клиентам, редактор — всем. Рекламодатель — только в бронь по своему договору и до времени выхода по плану.
 */
export function uploadDenied(
  user: Viewer,
  booking: {
    advertiserId: string | null
    contractClientId: string | null
    clientManagerId: string | null
    date: string
    time: string
    outcome: FactOutcome | null
  },
  now: Date,
): string | null {
  const denied = changeDenied(booking, user, 'materials.upload')
  if (denied) return denied
  if (
    user.role === 'advertiser' &&
    plannedAt(booking.date, booking.time) <= now
  ) {
    return 'Время публикации уже наступило — обратитесь к менеджеру'
  }
  return materialLocked(booking.outcome ? { outcome: booking.outcome } : null)
    ? 'Публикация уже вышла — материал не меняем'
    : null
}

/**
 * Что запомнить в факте: был ли материал согласован к выходу. У фактов,
 * внесённых до появления согласования, остаётся null — их итог не меняем.
 */
export function approvalAtRelease(
  outcome: FactOutcome,
  approved: boolean,
  previous:
    | { outcome: FactOutcome; materialApproved: boolean | null }
    | null
    | undefined,
): boolean | null {
  if (outcome !== 'published') return null
  if (previous?.outcome === 'published' && previous.materialApproved === null) {
    return null
  }
  return approved
}
