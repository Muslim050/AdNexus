import type { FormatKind } from './formats'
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
  return Array.from({ length: quantity }, () => once).flat()
}

/** Услуги позиции: одна строка на услугу, со сроком вместо слота. */
export const servicesOf = (target: Target, quantity: number): Line[] =>
  linesOf(target)
    .filter((line) => line.format.kind === 'service')
    .map((line) => ({ ...line, quantity: line.quantity * quantity }))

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
  /** Какая скидка вычтена, %. */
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
 * - Пакет и серия — по самой ранней публикации, услуга — по сроку, отдельные
 *   публикации — каждая по своему дню.
 * - Скидка договора на пакет не действует.
 */
export function quote(
  target: Target,
  quantity: number,
  /** Даты публикаций и сроки услуг; '' — ещё не назначены. */
  dates: string[],
  dues: string[],
  discount: number,
  /** Сумма, вписанная сотрудником: важнее расчёта. */
  manual: number | null = null,
): Quote {
  const date = earliest(dates.length ? dates : dues)
  const { price, weights } = priced(target, quantity, dates, date)
  const off =
    target.kind === 'package' ? 0 : Math.min(Math.max(discount, 0), 100)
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
        date ? (basePrice(p.format, date) ?? 0) : 0,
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

/** Позиция заказа из формы: ключи строк нужны, чтобы вернуть к ним ошибки. */
export interface OrderPosition {
  row: number
  kind: Target['kind']
  id: string
  quantity: number
  /** Сумма, вписанная сотрудником; null — по расчёту. */
  amount: number | null
  slots: { key: number; formatId: string; date: string; time: string }[]
  services: { key: number; formatId: string; due: string }[]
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

/**
 * Позиции заказа из скрытого поля формы. Проверяет только само введённое;
 * есть ли такая позиция в прайсе и свободны ли слоты — дело действия.
 * Ошибки: `positions.<row>.…`, `slots.<key>.…`, `services.<key>.due`.
 */
export function readPositions(raw: string): ReadPositions {
  const rows = asRecords(parse(raw))
  const refuse = (message: string): ReadPositions => ({
    ok: false,
    errors: { positions: message },
  })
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
      const due = isIsoDate(s.due) ? s.due : ''
      if (!due) errors[`services.${key}.due`] = 'Укажите срок'
      return { key, formatId: asText(s.formatId), due }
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
  return Object.keys(errors).length
    ? { ok: false, errors }
    : { ok: true, positions }
}
