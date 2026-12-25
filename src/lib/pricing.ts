/** Строка прайса: цена единицы с даты публикации. */
export interface PriceRow {
  price: string
  /** 'YYYY-MM-DD' — первый день, когда цена действует. */
  validFrom: string
}

export interface PricedFormat {
  /** В порядке внесения: из двух цен с одной датой верна поздняя. */
  prices: PriceRow[]
  impressions: number
  pricePerImpression: string | number
}

/** Цена на дату публикации: последняя с началом не позже неё. */
export function priceOn(prices: PriceRow[], date: string): number | null {
  let found: PriceRow | null = null
  for (const row of prices) {
    if (row.validFrom > date) continue
    if (!found || row.validFrom >= found.validFrom) found = row
  }
  return found && Number(found.price)
}

/**
 * Стоимость публикации до скидки: цена прайса на дату, без неё — показы ×
 * цена показа. null — цена не задана: это не то же, что 0 сум.
 */
export function basePrice(format: PricedFormat, date: string): number | null {
  return (
    priceOn(format.prices, date) ??
    (format.impressions * Number(format.pricePerImpression) || null)
  )
}

/**
 * Цена для справочника: на сегодня и та, что начнёт действовать позже.
 * `date` — на какой день сравнивать: пока прайс не начался — его первый день.
 */
export function priceOutlook(prices: PriceRow[], today: string) {
  const now = priceOn(prices, today)
  let from: string | null = null
  for (const { validFrom } of prices) {
    if (validFrom > today && (!from || validFrom < from)) from = validFrom
  }
  // Из цен с одной датой действует внесённая последней.
  const price = from && priceOn(prices, from)
  const next = from && price ? { price, validFrom: from } : null
  return { now, next, date: now === null && next ? next.validFrom : today }
}

/** До тийина: без хвостов вида 0,1 + 0,2. */
export const toCents = (sum: number) => Math.round(sum * 100) / 100

export interface PackageValue {
  /** Цена пакета целиком; null — не задана. */
  price: number | null
  /** Сколько стоили бы позиции по отдельности — те, у которых цена есть. */
  separately: number
  /** Позиции без цены на дату: с ними `separately` — сумма неполная. */
  missing: string[]
  /** На сколько пакет дешевле. null — сравнивать не с чем. */
  benefit: number | null
}

/**
 * Пакет на дату публикации. Скидки договора здесь нет намеренно: на пакеты
 * она не действует. Минимальное количество внутри пакета — тоже.
 */
export function packageValue(
  prices: PriceRow[],
  items: { name: string; quantity: number; format: PricedFormat }[],
  date: string,
): PackageValue {
  const price = priceOn(prices, date)
  const missing = new Set<string>()
  let sum = 0
  for (const { name, quantity, format } of items) {
    const unit = basePrice(format, date)
    if (unit === null) missing.add(name)
    else sum += unit * quantity
  }
  const separately = toCents(sum)
  const comparable = price !== null && items.length > 0 && missing.size === 0
  return {
    price,
    separately,
    missing: [...missing],
    benefit: comparable ? toCents(separately - price) : null,
  }
}

/** Сумма публикации по умолчанию: стоимость на дату минус скидка договора. */
export function suggestedAmount(
  format: PricedFormat | undefined,
  discount: string | number | null | undefined,
  date: string,
): number | null {
  const base = format ? basePrice(format, date) : null
  if (base === null) return null
  const off = Math.min(Math.max(Number(discount ?? 0), 0), 100)
  return toCents(base * (1 - off / 100))
}

interface AmountBasis {
  formatId: string
  contractId: string | null
  date: string
}

/**
 * Сумма заявки рекламодателя: что покажет форма и что запишет сервер. Сумму
 * могла вписать площадка, поэтому при правке меняем её, только если сменилось
 * то, из чего она складывается: формат, договор или цена на новую дату. Нет
 * цены на новую дату — прежнюю сумму не обнуляем. `amount: null` — цена не
 * задана, сумму назначит менеджер.
 */
export function requestAmount(
  format: PricedFormat,
  discount: string | number | null | undefined,
  next: AmountBasis,
  saved?: AmountBasis & { amount: string },
): { keep: boolean; amount: number | null } {
  const suggestion = suggestedAmount(format, discount, next.date)
  if (!saved || amountChanges(format, saved, next)) {
    return { keep: false, amount: suggestion }
  }
  // В базе «не задана» — тоже 0; настоящий 0 даёт только скидка 100%.
  const kept = Number(saved.amount) || (suggestion === 0 ? 0 : null)
  return { keep: true, amount: kept }
}

function amountChanges(
  format: PricedFormat,
  saved: AmountBasis & { amount: string },
  next: AmountBasis,
): boolean {
  if (
    saved.formatId !== next.formatId ||
    saved.contractId !== next.contractId
  ) {
    return true
  }
  const price = basePrice(format, next.date)
  if (price === null || saved.date === next.date) return false
  // Нулевая сумма — цены на прежнюю дату ещё не было: переносить её нельзя.
  return price !== basePrice(format, saved.date) || !Number(saved.amount)
}

/** Та же цена с той же датой уже действует — повтор отправки формы. */
export const isRepeatedPrice = (prices: PriceRow[], next: PriceRow) => {
  const last = prices.filter((p) => p.validFrom === next.validFrom).at(-1)
  return !!last && Number(last.price) === Number(next.price)
}
