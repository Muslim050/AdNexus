import type { BookingEventKind } from '@/db/schema'
import { withoutTerms, type Clearance } from './clearance'
import {
  grantOf,
  isStaffRole,
  ownsClient,
  type Right,
  type SessionUser,
} from './roles'
import type { BookingFact } from './facts'
import { clientFact, type StatMark, type StatVersion } from './stats'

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

export type Viewer = Pick<
  SessionUser,
  'id' | 'role' | 'advertiserId' | 'isAgency'
>

interface Owned {
  /** Бренд публикации. */
  advertiserId: string | null
  /** Чей договор: бренда или агентства. */
  contractClientId: string | null
  /** Кто отвечает за сторону договора, а без договора — за бренд. */
  clientManagerId: string | null
}

/**
 * Что человек видит в публикации: всё, всё кроме денег и договора (бренд — свою
 * через агентство, менеджер — чужого клиента) или только занятый слот. То же
 * для запросов — в lib/data/clientScope.ts.
 */
export function bookingAccess(
  row: Owned,
  user: Viewer,
): 'full' | 'noMoney' | 'none' {
  if (isStaffRole(user.role)) {
    return ownsClient(user, row.clientManagerId, 'money.read')
      ? 'full'
      : 'noMoney'
  }
  if (!user.advertiserId) return 'none'
  const ownContract = row.contractClientId === user.advertiserId
  if (user.isAgency) return ownContract ? 'full' : 'none'
  if (row.advertiserId !== user.advertiserId) return 'none'
  return ownContract || !row.contractClientId ? 'full' : 'noMoney'
}

export const AGENCY_READS =
  'Агентство только смотрит: бронь оформляет и меняет менеджер'

export const NOT_YOUR_CLIENT =
  'Это не ваш клиент — обратитесь к его ответственному менеджеру или администратору'

/** Чем заменить скрытую сумму. */
export function hiddenMoney(role: SessionUser['role'] | undefined) {
  if (role === 'advertiser') return 'Через агентство'
  return role && grantOf(role, 'money.read')
    ? 'Чужой договор'
    : 'Договор и суммы скрыты'
}

/**
 * Почему человек не вправе сделать это с публикацией; null — вправе. Сотруднику
 * решает `right`, а не видимость сумм: редактор грузит материал и без них.
 */
export function changeDenied(
  row: Owned,
  user: Viewer,
  right: Right,
): string | null {
  if (isStaffRole(user.role)) {
    return ownsClient(user, row.clientManagerId, right) ? null : NOT_YOUR_CLIENT
  }
  if (user.isAgency) return AGENCY_READS
  const access = bookingAccess(row, user)
  if (access === 'none') return 'Нет доступа к этой брони'
  return access === 'noMoney'
    ? 'Публикация размещена через агентство — изменить её может только менеджер'
    : null
}

/** Условия договора: кому договор чужой, видит публикацию без них. */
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
  stat: null,
  clearance: null,
} as const

interface Checked {
  fact: Pick<
    BookingFact,
    'outcome' | 'impressions' | 'screenshot' | 'paymentCleared'
  > | null
  stat: StatMark | null
  /** null — факт уже внесён, договора нет или допуск не читали. */
  clearance?: Clearance | null
}

/**
 * Проверка показов и допуск — внутренние: клиенту только проверенное число, а о
 * выходе без допуска он не узнаёт и по итогу стыковки.
 */
const forClient = <T extends Checked>(row: T) => ({
  ...row,
  fact: row.fact && {
    ...clientFact(row.fact as NonNullable<T['fact']>, row.stat),
    paymentCleared: null,
  },
  stat: null,
  clearance: null,
  stats: [] as StatVersion[],
})

/** Строка брони такой, какой её вправе видеть этот человек. */
export function forViewer<T extends Owned & Checked>(
  { contractClientId, clientManagerId, ...row }: T,
  user: Viewer,
) {
  const access = bookingAccess(
    { advertiserId: row.advertiserId, contractClientId, clientManagerId },
    user,
  )
  const seen = isStaffRole(user.role) ? row : forClient(row)
  if (access === 'full') return seen
  return access === 'noMoney'
    ? {
        ...seen,
        ...NO_MONEY,
        clearance: withoutTerms(seen.clearance ?? null),
        payments: [],
      }
    : {
        ...seen,
        ...HIDDEN,
        payments: [],
        materials: [],
        events: [],
        stats: [],
      }
}
