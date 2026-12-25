import type { BookingEventKind } from '@/db/schema'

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

/** Всё, что говорит, чья это бронь, — в чужом слоте этого нет. */
const HIDDEN = {
  masked: true,
  amount: '0',
  paid: '0',
  advance: '0',
  status: 'active',
  campaignName: '',
  comment: '',
  file: null,
  createdBy: '',
  managerId: null,
  managerName: null,
  advertiserId: null,
  contractId: null,
  advertiserName: null,
  advertiserLogo: null,
  advertiserColor: null,
  planImpressions: 0,
  fact: null,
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

/** Чужая бронь для рекламодателя — только занятый слот формата. */
export const maskForeign = <T extends { advertiserId: string | null }>(
  row: T,
  advertiserId: string | null,
) =>
  row.advertiserId && row.advertiserId === advertiserId
    ? row
    : { ...row, ...HIDDEN, payments: [], materials: [], events: [] }
