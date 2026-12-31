import type { BookingEventKind } from '@/db/schema'
import { BOOKING_STATUS, type BookingStatus } from '@/lib/bookings'
import type { PaymentEntry } from '@/lib/data/payments'
import type { BookingFact } from '@/lib/facts'
import type { AttachedFile } from '@/lib/files'
import type { Clearance } from '@/lib/clearance'
import type { MaterialVersion } from '@/lib/materials'
import type { StatMark, StatVersion } from '@/lib/stats'

export interface CalendarSlot {
  id: string
  date: string
  time: string
  status: BookingStatus
  /** Сумма публикации и оплачено — decimal-строки. */
  amount: string
  paid: string
  /** Аванс договора: сколько из него можно зачесть. */
  advance: string
  payments: BookingPayment[]
  /** Версии материала, новые сверху. */
  materials: MaterialVersion[]
  /** Переносы и поздние брони, новые сверху. */
  events: BookingEvent[]
  /** Чужой слот для рекламодателя: видно только, что он занят. */
  masked: boolean
  /** Публикация бренда через агентство: суммы и договор ему не показываем. */
  moneyHidden: boolean
  campaignName: string
  comment: string
  file: AttachedFile | null
  createdBy: string
  formatId: string
  formatName: string
  color: string
  managerId: string | null
  managerName: string | null
  advertiserId: string | null
  contractId: string | null
  advertiserName: string | null
  advertiserLogo: AttachedFile | null
  advertiserColor: string | null
  /** Показы по плану — из формата. */
  planImpressions: number
  fact: BookingFact | null
  /** Последняя версия показов и все версии, новые сверху; клиенту — пусто. */
  stat: StatMark | null
  stats: StatVersion[]
  /** Финансовый допуск; null — факт внесён, договора нет или смотрит клиент. */
  clearance: Clearance | null
  /** Агентство, по договору которого размещён бренд. */
  agencyName: string | null
  contractNumber: string | null
  contractDiscount: string | null
  contractStart: string | null
  contractEnd: string | null
  contractFile: AttachedFile | null
  /** Заказ и его позиция («START»); у одиночной брони — null. */
  orderId: string | null
  orderNumber: number | null
  orderItemId: string | null
  orderItemName: string | null
  /** Позиция — пакет: у публикации без своей цены доля нулевая. */
  inPackage: boolean
}

/** Зачёт поступления на эту публикацию. */
export interface BookingPayment {
  id: string
  paymentId: string
  /** Сколько из поступления ушло на публикацию. */
  amount: string
  /** Всё поступление: остальное — на другие строки. */
  total: string
  /** Куда ушло всё поступление, вместе с этой публикацией. */
  parts: PaymentEntry['parts']
  /** ISO-время оплаты. */
  paidAt: string
  comment: string
  createdBy: string
}

export interface BookingEvent {
  id: string
  kind: BookingEventKind
  fromDate: string | null
  fromTime: string | null
  toDate: string
  toTime: string
  /** Новое время было уже за дедлайном. */
  late: boolean
  reason: string
  /** Какое правило канала превышено. */
  note: string
  createdBy: string
  createdAt: string
}

export const CALENDAR_VIEWS = ['slots', 'month', 'week', 'day'] as const
export type CalendarView = (typeof CALENDAR_VIEWS)[number]

/**
 * Чья публикация — подпись слота после времени: «Artel · Зимняя кампания».
 * Рекламодатель видит только своё, поэтому бренд ему не повторяем.
 */
export const slotText = (s: CalendarSlot, ownBrand = false) =>
  s.masked
    ? 'Занято'
    : [!ownBrand && s.advertiserName, s.campaignName]
        .filter(Boolean)
        .join(' · ') || s.formatName

/** Своей цены у публикации нет: анонс оплачен вместе с пакетом. */
export const isBundled = (s: Pick<CalendarSlot, 'inPackage' | 'amount'>) =>
  s.inPackage && Number(s.amount) === 0

/** Всё о слоте одной строкой — подсказка при наведении. */
export const slotTitle = (s: CalendarSlot) =>
  [
    s.time,
    slotText(s),
    s.formatName,
    s.managerName ?? 'Менеджер не назначен',
    BOOKING_STATUS[s.status].label,
  ].join(' · ')

/** Список справа: день, неделя или все публикации лентой. */
export type ListMode = 'day' | 'week' | 'all'
export interface ListPeriod {
  mode: ListMode
  /** Первый день дня или недели; у ленты — сегодня. */
  from: string
  /** Сколько порций ленты загружено до сегодня и после. */
  up: number
  down: number
}

/** Параметры адреса, которыми живёт список справа. */
export const LIST_PARAMS = ['list', 'from', 'up', 'down'] as const

/** Список и площадка «Слотов»: переходы по календарю их не сбрасывают. */
export const KEPT_PARAMS = [...LIST_PARAMS, 'format'] as const

/** Дальше лента не грузится: за остальным — в «Заказы». */
export const FEED_MAX_PAGES = 20

/**
 * «Баннеры» — отдельный экран, а не режим сетки: там месяц по местам, и видят
 * его только сотрудники.
 */
export const BANNERS_VIEW = 'banners'

export const calendarHref = (
  view: CalendarView | typeof BANNERS_VIEW,
  date?: string,
  kept?: Iterable<[string, string]>,
) => {
  const params = new URLSearchParams({ view })
  if (date) params.set('d', date)
  for (const [key, value] of kept ?? []) params.set(key, value)
  return `/calendar?${params}`
}

/** Новый заказ с форматом и временем первой публикации. */
export const orderHref = (formatId: string, date: string, time: string) =>
  `/orders/new?${new URLSearchParams({ product: `format:${formatId}`, date, time })}`

/** «Баннеры» из других разделов: площадки «Слотов» там нет. */
export const bannersHref = (date: string) => calendarHref(BANNERS_VIEW, date)
