import {
  MAX_BANNER_DAYS,
  PERIOD_TOO_LONG,
  POOL_GONE,
  daysIn,
  deviceOf,
  isBannerMeasure,
  loadOf,
  type BannerDevice,
  type BannerMeasure,
  type PoolUse,
} from './banners'
import { formatDay } from './dates'
import type { AttachedFile } from './files'
import type { FormatKind } from './formats'
import { formatSum } from './forms'
import { basePrice, priceOn, toCents, type PriceRow } from './pricing'
import { isUuid } from './packages'
import { addDays, dayOfWeek, isIsoDate } from './week'

/** Позиция прайса, из которой собирают заказ. */
export interface OrderFormat {
  id: string
  name: string
  category: string
  unit: string
  color: string
  channel: string | null
  kind: FormatKind
  /** Чем считают показы баннера; null — не баннер. */
  banner: BannerMeasure | null
  slotsPerUnit: number
  minQuantity: number
  packageOnly: boolean
  isActive: boolean
  impressions: number
  pricePerImpression: string
  prices: PriceRow[]
}

export interface OrderPackage {
  id: string
  name: string
  isActive: boolean
  prices: PriceRow[]
  items: { format: OrderFormat; quantity: number; note: string }[]
}

/** Место, на которое сейчас продают баннеры: ёмкость и занятое. */
export interface OrderPool extends PoolUse {
  id: string
  place: string
  device: BannerDevice
  viewability: number
  formatIds: string[]
}

/** Прайс, из которого собирают заказ: общий для формы и сервера. */
export interface OrderCatalog {
  formats: OrderFormat[]
  packages: OrderPackage[]
  pools: OrderPool[]
}

/** Что стоит в позиции заказа. */
export type Target =
  | { kind: 'format'; format: OrderFormat }
  | { kind: 'package'; pkg: OrderPackage }

export const MAX_POSITIONS = 20
/** Выходов в одном заказе: все даты назначают в одной форме. */
export const MAX_PUBLICATIONS = 100
const MAX_QUANTITY = 1_000_000
/** Больше в сумму не вписать: дальше не поместится и колонка в базе. */
export const MAX_AMOUNT = 1e13

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/
export const isTime = (value: string) => TIME.test(value)

/* ------------------------------- развёртка ------------------------------- */

interface Line {
  format: OrderFormat
  quantity: number
  note: string
}

const linesOf = (target: Target): Line[] =>
  target.kind === 'package'
    ? target.pkg.items
    : [{ format: target.format, quantity: 1, note: '' }]

const slotsIn = (line: Line) =>
  line.format.kind === 'slot' ? line.quantity * line.format.slotsPerUnit : 0

/** Сколько выходов в позиции — без развёртки: количество могли опечатать. */
export const publicationCount = (target: Target, quantity: number) =>
  linesOf(target).reduce((n, line) => n + slotsIn(line), 0) * quantity

/** Публикации позиции по порядку: каждой нужны дата и время. */
export function publicationsOf(target: Target, quantity: number) {
  const once = linesOf(target).flatMap((line) =>
    Array.from({ length: slotsIn(line) }, () => ({
      format: line.format,
      note: line.note,
    })),
  )
  // У услуги количество бывает в сотни тысяч, а выходов нет.
  return once.length ? Array.from({ length: quantity }, () => once).flat() : []
}

/** Услуги позиции: одна строка на услугу, со сроком вместо слота. */
export const servicesOf = (target: Target, quantity: number): Line[] =>
  linesOf(target)
    .filter((line) => line.format.kind === 'service')
    .map((line) => ({ ...line, quantity: line.quantity * quantity }))

/** Места для строки баннера: пометка пакета «Mobile» оставляет только своё. */
export const poolsFor = (
  { format, note }: Pick<Line, 'format' | 'note'>,
  pools: OrderPool[],
) => {
  const device = deviceOf(note)
  return pools.filter(
    (p) => p.formatIds.includes(format.id) && (!device || p.device === device),
  )
}

/** Баннер заказа: сколько каких показов, где и когда. */
export interface OrderBanner {
  /** Ключ услуги в форме. */
  key: number
  formatId: string
  /** Тысяч показов продукта. */
  units: number
  measure: BannerMeasure
  pool: OrderPool
  startDate: string
  endDate: string
  /** Сколько обычных показов занимает. */
  load: number
}

/** Баннеры позиции, у которых уже выбраны место и период. */
export const bannersOf = (
  target: Target,
  quantity: number,
  services: ServiceInput[],
  pools: OrderPool[],
): OrderBanner[] =>
  servicesOf(target, quantity).flatMap((line, i) => {
    const measure = line.format.banner
    const { key, poolId, start, due } = services[i] ?? {}
    const pool = poolsFor(line, pools).find((p) => p.id === poolId)
    return measure && pool && key !== undefined && start && due && start <= due
      ? [
          {
            key,
            formatId: line.format.id,
            units: line.quantity,
            measure,
            pool,
            startDate: start,
            endDate: due,
            load: loadOf(line.quantity, measure, pool.viewability),
          },
        ]
      : []
  })

/** Почему позицию нельзя заказать; null — можно. */
export function orderRefusal(
  target: Target | undefined,
  quantity: number,
): { field: 'target' | 'quantity'; message: string } | null {
  const refuse = (message: string) => ({ field: 'target' as const, message })
  if (!target) return refuse('Позиция не найдена')
  if (target.kind === 'package') {
    const { pkg } = target
    if (!pkg.isActive) return refuse('Пакет отключён')
    if (!pkg.items.length) return refuse('В пакете нет ни одной позиции')
    const off = pkg.items.find((i) => !i.format.isActive)
    if (off) return refuse(`В пакете отключена позиция «${off.format.name}»`)
  } else {
    const { format } = target
    if (!format.isActive) return refuse('Позиция отключена')
    if (format.packageOnly) return refuse('Продаётся только в составе пакета')
  }
  const limit = (message: string) => ({ field: 'quantity' as const, message })
  // Минимум — только у отдельной позиции: внутри пакета он не действует.
  const min = target.kind === 'format' ? target.format.minQuantity : 1
  if (quantity < min) return limit(`Не меньше ${min}`)
  if (publicationCount(target, quantity) > MAX_PUBLICATIONS) {
    return limit(`Выходов в заказе — не больше ${MAX_PUBLICATIONS}`)
  }
  return null
}

/* --------------------------------- деньги -------------------------------- */

/**
 * Делит сумму по весам. Сумма долей точно равна исходной: остаток округления —
 * у последней публикации с ценой. Публикация без цены получает 0, а если цен
 * нет ни у одной — все поровну.
 */
export function splitAmount(total: number, weights: number[]): number[] {
  if (!weights.length) return []
  const priced = weights.some((w) => w > 0) ? weights : weights.map(() => 1)
  // Целые тийины в BigInt: произведение сумм в число уже не помещается.
  const cents = BigInt(Math.round(total * 100))
  const parts = priced.map((w) => BigInt(Math.round(w * 100)))
  const all = parts.reduce((s, p) => s + p, BigInt(0))
  const last = parts.findLastIndex((p) => p > BigInt(0))
  let rest = cents
  const shares = parts.map((p, i) => {
    if (i === last) return BigInt(0)
    const share = (cents * p) / all
    rest -= share
    return share
  })
  shares[last] = rest
  return shares.map((s) => Number(s) / 100)
}

export interface Quote {
  /** На какой день взята цена; null — дат ещё нет. */
  date: string | null
  /** Стоимость позиции по прайсу до скидки; null — цена не задана. */
  price: number | null
  /** Какая скидка вычтена, %. Из вписанной суммы её не вычитают. */
  discount: number
  /** Итог: вписанная сумма или расчёт. null — считать не из чего. */
  amount: number | null
  /** Доли публикаций — в порядке `publicationsOf`. */
  shares: number[]
}

const earliest = (days: string[]) =>
  days.reduce<string | null>(
    (min, day) => (day && (!min || day < min) ? day : min),
    null,
  )

/**
 * Сумма позиции и её доли по публикациям.
 * - Пакет и серия — по самой ранней публикации, услуга — по сроку, баннер — по
 *   первому дню показа, отдельные публикации — каждая по своему дню.
 * - Скидка договора на пакет не действует.
 */
export function quote(
  target: Target,
  quantity: number,
  /** Даты публикаций и дни услуг (`pricedOn`); '' — ещё не назначены. */
  dates: string[],
  dues: string[],
  discount: number,
  /** Сумма, вписанная сотрудником: важнее расчёта. */
  manual: number | null = null,
): Quote {
  const date = earliest(dates.length ? dates : dues)
  const { price, weights } = priced(target, quantity, dates, date)
  const off =
    target.kind === 'package' || manual !== null
      ? 0
      : Math.min(Math.max(discount, 0), 100)
  const amount =
    manual ?? (price === null ? null : toCents(price * (1 - off / 100)))
  return {
    date,
    price,
    discount: off,
    amount,
    shares: amount === null ? [] : splitAmount(amount, weights),
  }
}

function priced(
  target: Target,
  quantity: number,
  dates: string[],
  date: string | null,
): { price: number | null; weights: number[] } {
  if (target.kind === 'package') {
    const unit = date && priceOn(target.pkg.prices, date)
    return {
      price: unit ? toCents(unit * quantity) : null,
      weights: publicationsOf(target, quantity).map((p) =>
        // Цена серии — за все её выходы: на один приходится часть.
        date ? (basePrice(p.format, date) ?? 0) / p.format.slotsPerUnit : 0,
      ),
    }
  }
  const { format } = target
  if (format.kind === 'slot' && format.slotsPerUnit === 1) {
    const each = dates.map((d) => (d ? basePrice(format, d) : null))
    const known = each.filter((p) => p !== null)
    // Одинаковые публикации: без цены хотя бы у одной делим поровну.
    return known.length === each.length && each.length
      ? { price: toCents(known.reduce((s, p) => s + p, 0)), weights: known }
      : { price: null, weights: each.map(() => 1) }
  }
  const unit = date && basePrice(format, date)
  return {
    price: unit ? toCents(unit * quantity) : null,
    weights: dates.map(() => 1),
  }
}

/* ---------------------------------- даты --------------------------------- */

/**
 * Два выхода заказа на одно место: тот же формат или тот же канал в ту же
 * минуту. Ошибка — у второго, по его ключу.
 */
export function repeatedSlots(
  slots: { key: number; format: OrderFormat; date: string; time: string }[],
): Map<number, string> {
  const taken = new Set<string>()
  const errors = new Map<number, string>()
  for (const { key, format, date, time } of slots) {
    if (!date || !time) continue
    const own = `format|${format.id}|${date}|${time}`
    const place = `channel|${format.channel}|${date}|${time}`
    if (taken.has(own)) {
      errors.set(key, 'Повтор: такая публикация на это время в заказе уже есть')
    } else if (format.channel && taken.has(place)) {
      errors.set(
        key,
        `Повтор: на это время в заказе уже есть публикация в «${format.channel}»`,
      )
    }
    taken.add(own)
    taken.add(place)
  }
  return errors
}

export type ArrangeMode = 'daily' | 'weekdays'

/** Выходы серии подряд, в одно время: каждый день или по будням. */
export function arrangeSlots(
  start: string,
  time: string,
  count: number,
  mode: ArrangeMode,
) {
  const slots: { date: string; time: string }[] = []
  for (let day = start; slots.length < count; day = addDays(day, 1)) {
    if (mode === 'daily' || dayOfWeek(day) < 5) slots.push({ date: day, time })
  }
  return slots
}

/**
 * Выходы под новое количество или другой пакет: даты остаются у тех же
 * форматов по порядку, лишние уходят, недостающие — пустые.
 */
export function fitSlots<T extends { formatId: string }>(
  slots: T[],
  formatIds: string[],
  make: (formatId: string) => T,
): T[] {
  const left = [...slots]
  return formatIds.map((id) => {
    const at = left.findIndex((s) => s.formatId === id)
    return at < 0 ? make(id) : left.splice(at, 1)[0]
  })
}

/* ---------------------------------- форма -------------------------------- */

/** Услуга из формы. У баннера ещё место и первый день, а `due` — последний. */
export interface ServiceInput {
  key: number
  formatId: string
  due: string
  /** Чем считала показы форма; '' — не баннер, тогда пусто и остальное. */
  banner: BannerMeasure | ''
  start: string
  poolId: string
}

/** На какой день берут цену услуги. */
export const pricedOn = (s: ServiceInput) => (s.banner ? s.start : s.due)

/** Позиция заказа из формы: ключи строк нужны, чтобы вернуть к ним ошибки. */
export interface OrderPosition {
  row: number
  kind: Target['kind']
  id: string
  quantity: number
  /** Сумма, вписанная сотрудником; null — по расчёту. */
  amount: number | null
  slots: { key: number; formatId: string; date: string; time: string }[]
  services: ServiceInput[]
}

type ReadPositions =
  | { ok: true; positions: OrderPosition[] }
  | { ok: false; errors: Record<string, string> }

const asText = (value: unknown) => (typeof value === 'string' ? value : '')
const asRecords = (value: unknown) =>
  (Array.isArray(value) ? value : []).map(
    (item) => (item ?? {}) as Record<string, unknown>,
  )
const asKey = (value: unknown) =>
  Number.isSafeInteger(value) ? Number(value) : -1

function parse(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

/** Пусто — null, не число и вне границ — false. */
function readAmount(value: unknown): number | null | false {
  const plain = asText(value).replace(/\s/g, '').replace(',', '.')
  if (!plain) return null
  if (!/^\d+(\.\d*)?$/.test(plain)) return false
  const amount = Number(plain)
  return amount <= MAX_AMOUNT && toCents(amount)
}

/** Что введено в форме: значения, а у пустых и неверных ещё и ошибки. */
function parsePositions(
  raw: string,
):
  | { refusal: string }
  | { positions: OrderPosition[]; errors: Record<string, string> } {
  const rows = asRecords(parse(raw))
  const refuse = (refusal: string) => ({ refusal })
  if (!rows.length) return refuse('Добавьте хотя бы одну позицию')
  if (rows.length > MAX_POSITIONS) {
    return refuse(`Не больше ${MAX_POSITIONS} позиций в заказе`)
  }

  const errors: Record<string, string> = {}
  const positions = rows.map((r): OrderPosition => {
    const row = asKey(r.row)
    const id = asText(r.id)
    const typed = asText(r.quantity).replace(/\s/g, '')
    const quantity = /^\d+$/.test(typed) ? Number(typed) : 0
    const amount = readAmount(r.amount)
    if (!isUuid(id)) errors[`positions.${row}.target`] = 'Выберите позицию'
    if (quantity < 1 || quantity > MAX_QUANTITY) {
      errors[`positions.${row}.quantity`] = 'Целое число от 1 до 1 000 000'
    }
    if (amount === false) {
      errors[`positions.${row}.amount`] = 'Сумма — число, например 1 500 000'
    }
    const slots = asRecords(r.slots).map((s) => {
      const key = asKey(s.key)
      const date = isIsoDate(s.date) ? s.date : ''
      const time = TIME.test(asText(s.time)) ? asText(s.time) : ''
      if (!date) errors[`slots.${key}.date`] = 'Укажите дату'
      if (!time) errors[`slots.${key}.time`] = 'Укажите время'
      return { key, formatId: asText(s.formatId), date, time }
    })
    const services = asRecords(r.services).map((s) => {
      const key = asKey(s.key)
      const formatId = asText(s.formatId)
      const due = isIsoDate(s.due) ? s.due : ''
      const refuse = (field: string, message: string) => {
        errors[`services.${key}.${field}`] = message
      }
      if (!isBannerMeasure(s.banner)) {
        if (!due) refuse('due', 'Укажите срок')
        return {
          key,
          formatId,
          due,
          banner: '',
          start: '',
          poolId: '',
        } as const
      }
      const start = isIsoDate(s.start) ? s.start : ''
      const poolId = isUuid(asText(s.poolId)) ? asText(s.poolId) : ''
      if (!poolId) refuse('pool', 'Выберите место')
      if (!start) refuse('start', 'Укажите первый день')
      if (!due) refuse('due', 'Укажите последний день')
      else if (start && due < start) refuse('due', 'Окончание раньше начала')
      else if (start && daysIn(start, due) > MAX_BANNER_DAYS) {
        refuse('due', PERIOD_TOO_LONG)
      }
      return { key, formatId, due, banner: s.banner, start, poolId }
    })
    return {
      row,
      kind: r.kind === 'package' ? 'package' : 'format',
      id,
      quantity,
      amount: amount === false ? null : amount,
      slots,
      services,
    }
  })

  // По ключам возвращаем ошибки и находим файлы: повтор всё перепутал бы.
  const keys = positions.flatMap((p) => [...p.slots, ...p.services])
  if (
    new Set(keys.map((k) => k.key)).size !== keys.length ||
    new Set(positions.map((p) => p.row)).size !== positions.length
  ) {
    return refuse('Форма отправлена с ошибкой — откройте её заново')
  }
  return { positions, errors }
}

/**
 * Позиции заказа из скрытого поля формы. Проверяет только само введённое;
 * есть ли такая позиция в прайсе и свободны ли слоты — дело действия.
 * Ошибки: `positions.<row>.…`, `slots.<key>.…`, `services.<key>.…`.
 */
export function readPositions(raw: string): ReadPositions {
  const read = parsePositions(raw)
  if ('refusal' in read) {
    return { ok: false, errors: { positions: read.refusal } }
  }
  return Object.keys(read.errors).length
    ? { ok: false, errors: read.errors }
    : { ok: true, positions: read.positions }
}

/**
 * Позиции формы, которую ещё заполняют: пустые даты и сроки — не ошибка, а
 * невыбранная позиция просто пропускается. Количество проверяем сразу: без него
 * неизвестно, какие публикации проверять.
 */
export function draftPositions(
  raw: string,
): ReadPositions & { errors: Record<string, string> } {
  const read = parsePositions(raw)
  if ('refusal' in read) {
    return { ok: false, errors: { positions: read.refusal } }
  }
  const chosen = read.positions.filter((p) => isUuid(p.id))
  const field = (p: OrderPosition) => `positions.${p.row}.quantity`
  return {
    ok: true,
    positions: chosen.filter((p) => !read.errors[field(p)]),
    errors: Object.fromEntries(
      chosen.flatMap((p) => {
        const message = read.errors[field(p)]
        return message ? [[field(p), message]] : []
      }),
    ),
  }
}

/* ------------------------------ проверки заказа ------------------------------ */

type Errors = Record<string, string>

export const MEASURE_CHANGED =
  'Показы этой услуги стали считать иначе, пока форма была открыта. Проверьте строку и отправьте ещё раз'

const KEEP_ADDING = 'уберите позицию и добавьте её заново'

/**
 * Находит позицию в прайсе и сверяет, что форма знала её состав. Без `target`
 * публикации и услуги позиции сопоставить не с чем.
 */
export function resolveTarget(
  position: OrderPosition,
  catalog: OrderCatalog,
  /** Что делать, если состав пакета сменился под открытой формой. */
  advice = KEEP_ADDING,
): { target?: Target; errors: Errors } {
  const { row, kind, id, quantity } = position
  const format = catalog.formats.find((f) => f.id === id)
  const pkg = catalog.packages.find((p) => p.id === id)
  const target: Target | undefined =
    kind === 'package'
      ? pkg && { kind, pkg }
      : format && { kind: 'format', format }
  const refusal = orderRefusal(target, quantity)
  const refuse = (message: string, field = 'target') => ({
    errors: { [`positions.${row}.${field}`]: message },
  })
  if (!target || refusal) {
    return refuse(refusal?.message ?? 'Позиция не найдена', refusal?.field)
  }
  // Даты приходят по порядку состава: сменился состав — встали бы не туда.
  const same = (a: { formatId: string }[], b: { format: OrderFormat }[]) =>
    a.length === b.length && a.every((x, i) => x.formatId === b[i].format.id)
  if (
    !same(position.slots, publicationsOf(target, quantity)) ||
    !same(position.services, servicesOf(target, quantity))
  ) {
    return refuse(`Состав изменили, пока форма была открыта — ${advice}`)
  }
  // По прежнему счёту показов место посчитали бы неверно, а услуга, ставшая
  // баннером, прошла бы без места.
  const lines = servicesOf(target, quantity)
  if (
    position.services.some(
      (s, i) => s.banner !== (lines[i].format.banner ?? ''),
    )
  ) {
    return refuse(MEASURE_CHANGED)
  }
  const errors: Errors = {}
  for (const [i, s] of position.services.entries()) {
    if (
      s.banner &&
      !poolsFor(lines[i], catalog.pools).some((p) => p.id === s.poolId)
    ) {
      errors[`services.${s.key}.pool`] = POOL_GONE
    }
  }
  return { target, errors }
}

/** Выходов в заказе больше, чем можно; null — помещаются. */
export function publicationsRefusal(positions: OrderPosition[]) {
  const total = positions.reduce((n, p) => n + p.slots.length, 0)
  return total > MAX_PUBLICATIONS
    ? `Выходов в заказе — ${total}, а можно не больше ${MAX_PUBLICATIONS}`
    : null
}

/** Находит позиции в прайсе и сверяет, что форма знала их состав. */
export function resolveTargets(
  positions: OrderPosition[],
  catalog: OrderCatalog,
  advice = KEEP_ADDING,
) {
  const errors: Errors = {}
  const resolved = positions.flatMap((position) => {
    const found = resolveTarget(position, catalog, advice)
    Object.assign(errors, found.errors)
    return found.target ? [{ position, target: found.target }] : []
  })
  const tooMany = publicationsRefusal(positions)
  if (tooMany) errors.positions = tooMany
  return Object.keys(errors).length
    ? { ok: false as const, errors }
    : { ok: true as const, positions: resolved }
}

/** Позиция без суммы заказ не проходит: иначе записалось бы 0 сум. */
export function amountErrors(
  items: { position: OrderPosition; quote: Quote }[],
) {
  const errors: Errors = {}
  for (const { position, quote } of items) {
    if (quote.amount === null) {
      errors[`positions.${position.row}.amount`] =
        `Цена на ${formatDay(quote.date)} не задана — впишите сумму`
    } else if (Math.max(quote.amount, quote.price ?? 0) > MAX_AMOUNT) {
      errors[`positions.${position.row}.quantity`] = 'Слишком большая сумма'
    }
  }
  return errors
}

/** Файлы публикаций: обязательный — у каждой, один файл — один раз. */
export function fileErrors(
  placements: { key: number; file: AttachedFile | null }[],
  required: boolean,
) {
  const errors: Errors = {}
  const seen = new Set<string>()
  for (const { key, file } of placements) {
    if (!file) {
      if (required) {
        errors[`slots.${key}.file`] = 'Для этого рекламодателя ролик обязателен'
      }
      continue
    }
    if (seen.has(file.pathname)) {
      errors[`slots.${key}.file`] =
        'Этот файл уже приложен к другой публикации — загрузите его отдельно'
    }
    seen.add(file.pathname)
  }
  return errors
}

/** Итог заказа — строкой, как его сверяют форма и сервер. */
export const orderTotal = (quotes: (Quote | null)[]) =>
  quotes.every((q) => q !== null && q.amount !== null)
    ? quotes.reduce((sum, q) => sum + (q?.amount ?? 0), 0).toFixed(2)
    : ''

/**
 * Итог из формы — не цена, а сверка: сотрудник назвал клиенту то, что видел.
 * Разошёлся с расчётом сервера — заказ не пишем.
 */
export function totalRefusal(
  seen: string,
  quotes: Quote[],
  what: 'заказ' | 'позиция' = 'заказ',
) {
  const total = orderTotal(quotes)
  return seen === total
    ? null
    : `Прайс или скидка договора изменились, пока форма была открыта: теперь ${what} стоит ${formatSum(total)}. Проверьте суммы и отправьте ещё раз`
}
