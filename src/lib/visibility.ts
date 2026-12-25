import type { BookingEventKind } from '@/db/schema'
import type { SessionUser } from './roles'

/**
 * Причины и поздние брони — внутренняя кухня площадки: рекламодателю отдаём
 * только сами переносы.
 */
export const visibleEvents = <
  T extends { kind: BookingEventKind; late: boolean; reason: string },
>(
  events: T[],
  internal: boolean,
): T[] =>
  internal
    ? events
    : events
        .filter((e) => e.kind === 'moved')
        .map((e) => ({ ...e, late: false, reason: '' }))

export type Viewer = Pick<SessionUser, 'role' | 'advertiserId' | 'isAgency'>

interface Owned {
  /** Бренд публикации. */
  advertiserId: string | null
  /** Чей договор: бренда или агентства. */
  contractClientId: string | null
}

/**
 * Что клиент видит в публикации: всё, всё кроме денег и договора (бренд — свою
 * через агентство) или только занятый слот. То же для запросов — в
 * lib/data/clientScope.ts.
 */
export function bookingAccess(
  row: Owned,
  user: Viewer,
): 'full' | 'noMoney' | 'none' {
  if (user.role !== 'advertiser') return 'full'
  if (!user.advertiserId) return 'none'
  const ownContract = row.contractClientId === user.advertiserId
  if (user.isAgency) return ownContract ? 'full' : 'none'
  if (row.advertiserId !== user.advertiserId) return 'none'
  return ownContract || !row.contractClientId ? 'full' : 'noMoney'
}

export const AGENCY_READS =
  'Агентство только смотрит: бронь оформляет и меняет менеджер'

/** Почему клиент не вправе менять публикацию; null — вправе. */
export function changeDenied(row: Owned, user: Viewer): string | null {
  if (user.role !== 'advertiser') return null
  if (user.isAgency) return AGENCY_READS
  const access = bookingAccess(row, user)
  if (access === 'none') return 'Нет доступа к этой брони'
  return access === 'noMoney'
    ? 'Публикация размещена через агентство — изменить её может только менеджер'
    : null
}

/** Условия агентства: бренду его публикацию показываем без них. */
const NO_MONEY = {
  moneyHidden: true,
  amount: '0',
  paid: '0',
  advance: '0',
  comment: '',
  contractId: null,
  agencyName: null,
  contractNumber: null,
  contractDiscount: null,
  contractStart: null,
  contractEnd: null,
  contractFile: null,
  orderId: null,
  orderNumber: null,
  orderItemId: null,
  orderItemName: null,
  inPackage: false,
} as const

/** Всё, что говорит, чья это бронь, — в чужом слоте этого нет. */
const HIDDEN = {
  ...NO_MONEY,
  masked: true,
  status: 'active',
  campaignName: '',
  file: null,
  createdBy: '',
  managerId: null,
  managerName: null,
  advertiserId: null,
  advertiserName: null,
  advertiserLogo: null,
  advertiserColor: null,
  planImpressions: 0,
  fact: null,
} as const

/** Строка брони такой, какой её вправе видеть этот человек. */
export function forViewer<T extends Owned>(
  { contractClientId, ...row }: T,
  user: Viewer,
) {
  const access = bookingAccess(
    { advertiserId: row.advertiserId, contractClientId },
    user,
  )
  if (access === 'full') return row
  return access === 'noMoney'
    ? { ...row, ...NO_MONEY, payments: [] }
    : { ...row, ...HIDDEN, payments: [], materials: [], events: [] }
}
