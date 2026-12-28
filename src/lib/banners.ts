import { formatDay, formatPeriod } from './dates'
import { addDays, todayTashkent } from './week'

/** Продукт считают обычными показами (CPM) или видимыми (vCPM). */
export const BANNER_MEASURES = ['cpm', 'vcpm'] as const
export type BannerMeasure = (typeof BANNER_MEASURES)[number]
export const isBannerMeasure = (value: unknown): value is BannerMeasure =>
  BANNER_MEASURES.includes(value as BannerMeasure)

export const MEASURE: Record<BannerMeasure, string> = {
  cpm: 'CPM',
  vcpm: 'vCPM',
}

/** Ответ формы «показами не считается»: пустой значил бы «не выбрали». */
export const NOT_BANNER = 'no'

export const BANNER_DEVICES = ['mobile', 'desktop'] as const
export type BannerDevice = (typeof BANNER_DEVICES)[number]
export const isBannerDevice = (value: unknown): value is BannerDevice =>
  BANNER_DEVICES.includes(value as BannerDevice)

export const DEVICE: Record<BannerDevice, string> = {
  mobile: 'Mobile',
  desktop: 'Desktop',
}

export const poolName = (pool: { place: string; device: BannerDevice }) =>
  `${pool.place} · ${DEVICE[pool.device]}`

/** Устройство из пометки в составе пакета: «Mobile». null — любое. */
export const deviceOf = (note: string): BannerDevice | null =>
  BANNER_DEVICES.find((d) => d === note.trim().toLowerCase()) ?? null

/** Единица баннера — всегда 1000 показов. */
export const BANNER_UNIT = 1000
export const bannerUnit = (measure: BannerMeasure) =>
  `${BANNER_UNIT} ${MEASURE[measure]}`
/** Дольше одной строкой не продаём: в дате, скорее всего, опечатка. */
export const MAX_BANNER_DAYS = 366
export const PERIOD_TOO_LONG = `Период — не длиннее ${MAX_BANNER_DAYS} дней`

const DAY = 86_400_000
/** Сколько дней в периоде, вместе с первым и последним. */
export const daysIn = (start: string, end: string) =>
  Math.round((Date.parse(end) - Date.parse(start)) / DAY) + 1

/* -------------------------------- ёмкость -------------------------------- */

/** Сколько обычных показов занимают `units` тысяч показов продукта. */
export const loadOf = (
  units: number,
  measure: BannerMeasure,
  viewability: number,
) =>
  measure === 'cpm'
    ? units * BANNER_UNIT
    : Math.ceil((units * BANNER_UNIT * 100) / viewability)

/** Обычные показы — в показах продукта: у vCPM видимых меньше. */
export const inMeasure = (
  impressions: number,
  measure: BannerMeasure,
  viewability: number,
) =>
  measure === 'cpm'
    ? impressions
    : Math.floor((impressions * viewability) / 100)

interface Period {
  startDate: string
  endDate: string
}

/** Ёмкость места по периодам и то, что из неё продано. */
export interface PoolUse {
  capacity: (Period & { impressions: number })[]
  booked: (Period & { load: number })[]
}

const on = (day: string) => (p: Period) =>
  p.startDate <= day && day <= p.endDate
const perDay = (p: Period, amount: number) =>
  amount / daysIn(p.startDate, p.endDate)

/**
 * Один день места: ёмкость и продано. Показы делим поровну по дням периода.
 * null — ёмкость на этот день не внесли, и это не ноль.
 */
function dayUse({ capacity, booked }: PoolUse, day: string) {
  const there = capacity.filter(on(day))
  return {
    capacity: there.length
      ? there.reduce((n, c) => n + perDay(c, c.impressions), 0)
      : null,
    booked: booked.filter(on(day)).reduce((n, b) => n + perDay(b, b.load), 0),
  }
}

const daysOf = (start: string, end: string) =>
  Array.from({ length: Math.max(daysIn(start, end), 0) }, (_, i) =>
    addDays(start, i),
  )

/** Подряд идущие дни — периодами. */
export function toPeriods(days: string[]): Period[] {
  const periods: Period[] = []
  for (const day of days) {
    const last = periods.at(-1)
    if (last && addDays(last.endDate, 1) === day) last.endDate = day
    else periods.push({ startDate: day, endDate: day })
  }
  return periods
}

/** Меньше показа: столько теряет деление на дни. То же число — в SQL. */
const ROUNDING = 0.001

/**
 * Сколько обычных показов ещё помещается на эти дни: решает самый занятый
 * день. Так же считает SQL в `data/banners.ts` — меняйте вместе, их сверяет
 * tests/banners.test.ts.
 */
export function freeOn(
  use: PoolUse,
  start: string,
  end: string,
): { free: number; missing: Period[] } {
  const days = daysOf(start, end)
  const missing: string[] = []
  let least = Infinity
  for (const day of days) {
    const { capacity, booked } = dayUse(use, day)
    if (capacity === null) missing.push(day)
    else least = Math.min(least, capacity - booked)
  }
  return {
    free:
      missing.length || !days.length
        ? 0
        : Math.max(0, Math.floor(least * days.length + ROUNDING)),
    missing: toPeriods(missing),
  }
}

/** Итог места за период: ёмкость, продано, свободно и сверх ёмкости. */
export function poolTotals(use: PoolUse, start: string, end: string) {
  const total = { capacity: 0, sold: 0, free: 0, over: 0 }
  const missing: string[] = []
  for (const day of daysOf(start, end)) {
    const { capacity, booked } = dayUse(use, day)
    total.sold += booked
    if (capacity === null) {
      missing.push(day)
      continue
    }
    total.capacity += capacity
    total.free += Math.max(0, capacity - booked)
    total.over += Math.max(0, booked - capacity)
  }
  return {
    capacity: Math.round(total.capacity),
    sold: Math.round(total.sold),
    free: Math.round(total.free),
    over: Math.round(total.over),
    missing: toPeriods(missing),
  }
}

/** Проданные дни, на которые ёмкости нет: её убрали или сдвинули период. */
export function soldWithoutCapacity({ capacity, booked }: PoolUse): Period[] {
  const days = new Set(booked.flatMap((b) => daysOf(b.startDate, b.endDate)))
  return toPeriods([...days].filter((day) => !capacity.some(on(day))).sort())
}

/* --------------------------------- отказы -------------------------------- */

const number = (n: number) => n.toLocaleString('ru-RU')

const SHOWS = new Intl.PluralRules('ru')
/** «300 000 видимых показов» — в чём считают продукт. */
export function showsText(n: number, measure: BannerMeasure) {
  const form = SHOWS.select(n)
  const word = form === 'one' ? 'показ' : form === 'few' ? 'показа' : 'показов'
  const seen = form === 'one' ? 'видимый ' : 'видимых '
  return `${number(n)} ${measure === 'vcpm' ? seen : ''}${word}`
}

const MAX_LISTED = 3
/** «01.01.2027 — 05.01.2027, 09.01.2027 и ещё 2» */
export const periodsText = (periods: Period[]) =>
  periods
    .slice(0, MAX_LISTED)
    .map((p) =>
      p.startDate === p.endDate
        ? formatDay(p.startDate)
        : formatPeriod(p.startDate, p.endDate),
    )
    .join(', ') +
  (periods.length > MAX_LISTED ? ` и ещё ${periods.length - MAX_LISTED}` : '')

/** «показ 01.01.2027 — 31.01.2027» — период проданного баннера. */
export const showText = (startDate: string, endDate: string) =>
  `показ ${periodsText([{ startDate, endDate }])}`

export const missingText = (periods: Period[]) =>
  `Ёмкость не внесена: ${periodsText(periods)}. Вносит её директор или администратор`

export const POOL_GONE = 'Место только что изменили — выберите его заново'

/** Почему баннер не записать. */
export interface BannerIssue {
  /** Место отключили, изменили или убрали из него продукт. */
  gone: boolean
  missing: Period[]
  /** Сколько обычных показов ещё помещается. */
  free: number
}

export const issueText = (
  { gone, missing, free }: BannerIssue,
  asked: { units: number; measure: BannerMeasure; viewability: number },
) =>
  gone
    ? POOL_GONE
    : missing.length
      ? missingText(missing)
      : `Свободно ${showsText(inMeasure(free, asked.measure, asked.viewability), asked.measure)}, а нужно ${number(asked.units * BANNER_UNIT)}. Уменьшите количество или возьмите другие дни`

/* ---------------------------------- факт --------------------------------- */

export interface BannerFact {
  /** Всего с начала периода. */
  impressions: number
  measuredOn: string
  /** ISO-время записи. */
  createdAt: string
}

/**
 * Что вышло по факту. `short` — недобор, известен только с итоговым замером:
 * число на последний день периода или позже, внесённое, когда показ уже
 * кончился. Внесли в сам последний день — показ ещё шёл, и это не итог. Что
 * делать с недобором, решает договор.
 */
export function bannerResult(
  banner: { units: number; startDate: string; endDate: string },
  fact: BannerFact | null,
  today: string,
) {
  const plan = banner.units * BANNER_UNIT
  const over = banner.endDate < today
  if (!fact) return { state: over ? 'unknown' : 'waiting', plan } as const
  const final =
    fact.measuredOn >= banner.endDate &&
    todayTashkent(new Date(fact.createdAt)) > banner.endDate
  return {
    state: final ? 'final' : over ? 'unfinished' : 'running',
    plan,
    shown: fact.impressions,
    short: final ? Math.max(0, plan - fact.impressions) : null,
    /** Сколько ждали бы к дню замера при ровном показе. */
    expected:
      fact.measuredOn >= banner.endDate
        ? plan
        : Math.round(
            (plan * daysIn(banner.startDate, fact.measuredOn)) /
              daysIn(banner.startDate, banner.endDate),
          ),
  } as const
}

export type BannerResult = ReturnType<typeof bannerResult>

/** Факт одной строкой — в календаре и в карточке заказа. */
export function resultText(result: BannerResult, measuredOn = ''): string {
  if (result.shown === undefined) {
    return result.state === 'unknown'
      ? 'Показ закончился, факт не внесён'
      : 'Показы ещё не внесены'
  }
  const shown =
    `Показано ${number(result.shown)} из ${number(result.plan)}` +
    (measuredOn && ` на ${formatDay(measuredOn)}`)
  if (result.state === 'final') {
    return result.short
      ? `${shown}, недобор ${number(result.short)}`
      : `${shown}, план выполнен`
  }
  return result.state === 'unfinished'
    ? `${shown}, итогового замера нет`
    : shown
}

/** Ждёт ли факт сотрудника: показ кончился, а итога нет или он с недобором. */
export const needsLook = (result: BannerResult) =>
  result.state === 'unknown' ||
  result.state === 'unfinished' ||
  (result.state === 'final' && !!result.short)

/* ------------------------------- календарь ------------------------------- */

const later = (a: string, b: string) => (a > b ? a : b)
const earlier = (a: string, b: string) => (a < b ? a : b)

/**
 * Полоски месяца: с какой по какую колонку (с единицы, `to` — за последней) и в
 * какой строке, чтобы показы на одни дни не легли друг на друга.
 */
export function toBars<T extends Period>(
  sales: T[],
  from: string,
  to: string,
): (T & { from: number; to: number; lane: number })[] {
  const ends: string[] = []
  return sales
    .filter((s) => s.startDate <= to && s.endDate >= from)
    .sort((a, b) =>
      a.startDate === b.startDate
        ? b.endDate.localeCompare(a.endDate)
        : a.startDate.localeCompare(b.startDate),
    )
    .map((s) => {
      const start = later(s.startDate, from)
      const end = earlier(s.endDate, to)
      const free = ends.findIndex((day) => day < start)
      const lane = free < 0 ? ends.length : free
      ends[lane] = end
      return {
        ...s,
        from: daysIn(from, start),
        to: daysIn(from, end) + 1,
        lane: lane + 1,
      }
    })
}

/**
 * Итог места за месяц словами. Ёмкости нет — так и пишем: ноль значил бы, что
 * показов не бывает.
 */
export function monthNotes(use: PoolUse, from: string, to: string) {
  const { capacity, sold, free, over, missing } = poolTotals(use, from, to)
  const nothing = !use.capacity.some(
    (c) => c.startDate <= to && c.endDate >= from,
  )
  const soldText = sold ? `продано ${number(sold)}` : 'ничего не продано'
  const clipped = use.booked
    .filter((b) => b.startDate <= to && b.endDate >= from)
    .map((b) => ({
      ...b,
      startDate: later(b.startDate, from),
      endDate: earlier(b.endDate, to),
    }))
  return {
    total: nothing
      ? `Ёмкость на этот месяц не внесена, ${soldText}`
      : `Ёмкость ${number(capacity)}, ${soldText}`,
    over: over > 0 ? `Перепродано на ${number(over)}` : '',
    free: nothing
      ? ''
      : free > 0
        ? // Перепродан один день — свободны могут быть другие.
          `Свободно ${number(free)}${over > 0 ? ' в остальные дни' : ''}`
        : over > 0
          ? ''
          : 'Свободных показов нет',
    /** Внесена не на все дни; пусто — на все или ни на один. */
    missing:
      !nothing && missing.length
        ? `Ёмкость не внесена: ${periodsText(missing)}`
        : '',
    uncovered: soldWithoutCapacity({ capacity: use.capacity, booked: clipped }),
  }
}
