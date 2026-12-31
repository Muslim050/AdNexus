import type { BadgeTone } from '@/components/ui/Badge'
import type { BookingStatus } from './bookings'
import { plannedAt, type BookingFact } from './facts'
import type { AttachedFile } from './files'
import { sumMoney } from './orderPlan'
import { reportable, statState, type StatMark } from './stats'

/** Больше строк клиент не прочтёт, а печать страницы со скриншотами зависнет. */
export const MAX_REPORT_ROWS = 300

/** Срок ссылки на выбор, в днях. */
export const REPORT_DAYS = [30, 90, 365] as const
export const DEFAULT_REPORT_DAYS = 90

export type ClientStatus = 'released' | 'missed' | 'planned' | 'unconfirmed'

/** Слова для клиента: внутренние итоги стыковки сюда не попадают. */
export const CLIENT_STATUS: Record<
  ClientStatus,
  { label: string; tone: BadgeTone }
> = {
  released: { label: 'Вышла', tone: 'success' },
  missed: { label: 'Не вышла', tone: 'danger' },
  planned: { label: 'Запланирована', tone: 'muted' },
  unconfirmed: { label: 'Ждёт подтверждения', tone: 'info' },
}

/** Снимок отчёта: лежит в базе и после создания не меняется. */
export interface ReportData {
  /** Когда сняли данные, ISO. */
  takenAt: string
  /** Бренд, а в отчёте по договору агентства — агентство. */
  advertiser: string
  /** Заказ бренда через агентство; в прежних снимках поля нет. */
  agency?: string
  contract: string
  /** Номер заказа; null — отчёт по всему договору. */
  order: number | null
  campaign: string
  from: string | null
  to: string | null
  note: string
  /** Всё вышло, посчитано и выполнено. */
  final: boolean
  publications: ReportPublication[]
  services: ReportService[]
  totals: ReportTotals
  /** Есть, только если сотрудник решил показать суммы. */
  money?: { total: number; paid: number; left: number }
}

export interface ReportPublication {
  name: string
  /** Есть только в отчёте по договору агентства. */
  brand?: string
  campaign: string
  date: string
  time: string
  status: ClientStatus
  publishedAt: string | null
  link: string
  /** 0 — показы не планировали. */
  planImpressions: number
  /** null — данных нет, это не ноль. */
  impressions: number | null
  /** Число внесли, но не проверили; в прежних снимках поля нет. */
  unverified?: true
  screenshot: Pick<AttachedFile, 'pathname' | 'name' | 'contentType'> | null
  amount?: number
}

export interface ReportService {
  name: string
  /** Есть только в отчёте по договору агентства. */
  brand?: string
  /** Пакет, в который входит услуга. */
  pack: string
  quantity: number
  unit: string
  dueDate: string
  /** Первый день показа — только у баннера; в прежних снимках поля нет. */
  startDate?: string
  done: boolean
  /** null — своей цены нет: она в цене пакета. */
  amount?: number | null
}

export interface ReportTotals {
  released: number
  missed: number
  /** Ещё нет факта: и будущие, и те, что ждут подтверждения. */
  waiting: number
  servicesDone: number
  planImpressions: number
  impressions: number
  /** Вышли, показы планировали, но ещё не внесли. */
  noImpressions: number
  /** Вышли, а показы ещё на проверке; в прежних снимках поля нет. */
  unverified?: number
}

export interface ReportSource {
  publications: {
    name: string
    brand: string
    campaign: string
    date: string
    time: string
    status: BookingStatus
    amount: string
    paid: string
    planImpressions: number
    fact: Pick<
      BookingFact,
      | 'outcome'
      | 'publishedAt'
      | 'link'
      | 'impressions'
      | 'planImpressions'
      | 'screenshot'
    > | null
    stat: StatMark | null
  }[]
  services: {
    itemId: string
    name: string
    brand: string
    /** Имя позиции-пакета; у отдельной услуги пусто. */
    pack: string
    quantity: number
    unit: string
    dueDate: string
    startDate: string | null
    done: boolean
    /** Цена и оплата позиции целиком. */
    amount: string
    paid: string
    /** У позиции есть публикации — деньги считаются по ним. */
    hasSlots: boolean
  }[]
}

export type ReportHeader = Pick<
  ReportData,
  | 'advertiser'
  | 'agency'
  | 'contract'
  | 'order'
  | 'campaign'
  | 'from'
  | 'to'
  | 'note'
> & {
  withMoney: boolean
  /** Договор агентства: у каждой строки пишем, чья она. */
  withBrands: boolean
}

function clientStatus(
  plan: { date: string; time: string },
  fact: Pick<BookingFact, 'outcome'> | null,
  now: Date,
): ClientStatus {
  if (fact) return fact.outcome === 'published' ? 'released' : 'missed'
  return plannedAt(plan.date, plan.time) <= now ? 'unconfirmed' : 'planned'
}

/**
 * Снимок для клиента. Поля перечислены поимённо: комментарии, сотрудники и
 * материалы сюда не попадают, а суммы — только по решению сотрудника.
 * Заявки «Отправлен» пропускаем: их ещё не приняли.
 */
export function buildReport(
  header: ReportHeader,
  source: ReportSource,
  now: Date,
): ReportData {
  const { withMoney, withBrands, ...head } = header
  const brandOf = (row: { brand: string }) =>
    withBrands && row.brand ? { brand: row.brand } : {}
  const inPeriod = (day: string) =>
    (!head.from || day >= head.from) && (!head.to || day <= head.to)
  const slots = source.publications
    .filter((p) => p.status !== 'sent' && inPeriod(p.date))
    .sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`))

  // Деньги позиции без публикаций стоят у её самой ранней услуги — как день
  // начисления в «Финансах». Остальные услуги той же позиции — без цены.
  const priced = new Set<string>()
  const services = source.services
    .toSorted((a, b) => a.dueDate.localeCompare(b.dueDate))
    .map((s) => {
      const own = !s.hasSlots && !priced.has(s.itemId)
      if (own) priced.add(s.itemId)
      return { ...s, own }
    })
    .filter((s) => inPeriod(s.dueDate))

  const publications = slots.map((p): ReportPublication => {
    const released = p.fact?.outcome === 'published' ? p.fact : null
    // Скриншот — доказательство числа: пока число не проверили, нет и его.
    const unverified =
      statState(p.fact, p.stat) !== null && !reportable(p.fact, p.stat)
    return {
      name: p.name,
      ...brandOf(p),
      campaign: p.campaign,
      date: p.date,
      time: p.time,
      status: clientStatus(p, p.fact, now),
      publishedAt: released?.publishedAt
        ? new Date(released.publishedAt).toISOString()
        : null,
      link: released?.link ?? '',
      planImpressions: p.fact?.planImpressions ?? p.planImpressions,
      impressions: unverified ? null : (released?.impressions ?? null),
      ...(unverified ? { unverified: true as const } : {}),
      screenshot:
        released?.screenshot && !unverified
          ? {
              pathname: released.screenshot.pathname,
              name: released.screenshot.name,
              contentType: released.screenshot.contentType,
            }
          : null,
      ...(withMoney ? { amount: Number(p.amount) } : {}),
    }
  })
  const count = (status: ClientStatus) =>
    publications.filter((p) => p.status === status).length
  const totals: ReportTotals = {
    released: count('released'),
    missed: count('missed'),
    waiting: count('planned') + count('unconfirmed'),
    servicesDone: services.filter((s) => s.done).length,
    planImpressions: publications.reduce((n, p) => n + p.planImpressions, 0),
    impressions: publications.reduce((n, p) => n + (p.impressions ?? 0), 0),
    noImpressions: publications.filter(
      (p) =>
        p.status === 'released' &&
        p.planImpressions > 0 &&
        p.impressions === null &&
        !p.unverified,
    ).length,
    unverified: publications.filter((p) => p.unverified).length,
  }
  const charged = [...slots, ...services.filter((s) => s.own)]

  return {
    ...head,
    takenAt: now.toISOString(),
    final:
      totals.waiting === 0 &&
      totals.noImpressions === 0 &&
      !totals.unverified &&
      totals.servicesDone === services.length,
    publications,
    services: services.map((s) => ({
      name: s.name,
      ...brandOf(s),
      pack: s.pack,
      quantity: s.quantity,
      unit: s.unit,
      dueDate: s.dueDate,
      ...(s.startDate ? { startDate: s.startDate } : {}),
      done: s.done,
      ...(withMoney ? { amount: s.own ? Number(s.amount) : null } : {}),
    })),
    totals,
    ...(withMoney
      ? {
          money: {
            total: sumMoney(charged.map((c) => Number(c.amount))),
            paid: sumMoney(charged.map((c) => Number(c.paid))),
            // Переплата одной строки не гасит долг другой.
            left: sumMoney(
              charged.map((c) =>
                Math.max(0, Number(c.amount) - Number(c.paid)),
              ),
            ),
          },
        }
      : {}),
  }
}

/** Тот же отчёт без единой суммы. */
export const hideMoney = (data: ReportData): ReportData => ({
  ...data,
  money: undefined,
  publications: data.publications.map((p) => ({ ...p, amount: undefined })),
  services: data.services.map((s) => ({ ...s, amount: undefined })),
})

/**
 * Отчёт для того, кому закрыты сделки клиента: без сумм, договора, агентства,
 * номера заказа и названий пакетов.
 */
export const hideDeal = (data: ReportData): ReportData => ({
  ...hideMoney(data),
  contract: '',
  order: null,
  agency: undefined,
  services: data.services.map((s) => ({ ...s, amount: undefined, pack: '' })),
})

export type ReportState = 'live' | 'expired' | 'revoked'

/** Открывается ли ссылка. В сам момент срока — уже нет. */
export const reportState = (
  report: { expiresAt: Date | string; revokedAt: Date | string | null },
  now: Date,
): ReportState =>
  report.revokedAt
    ? 'revoked'
    : new Date(report.expiresAt) <= now
      ? 'expired'
      : 'live'

/** За что отчёт: «Договор № 5» или «Заказ № 7». */
export const reportSubject = (r: Pick<ReportData, 'contract' | 'order'>) =>
  r.order === null ? `Договор № ${r.contract}` : `Заказ № ${r.order}`
