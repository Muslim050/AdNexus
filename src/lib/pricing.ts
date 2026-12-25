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

/** Сумма публикации по умолчанию: стоимость на дату минус скидка договора. */
export function suggestedAmount(
  format: PricedFormat | undefined,
  discount: string | number | null | undefined,
  date: string,
): number | null {
  const base = format ? basePrice(format, date) : null
  if (base === null) return null
  const off = Math.min(Math.max(Number(discount ?? 0), 0), 100)
  return Math.round(base * (1 - off / 100) * 100) / 100
}

interface AmountBasis {
  formatId: string
  contractId: string | null
  date: string
}

/**
 * Пересчитывать ли сумму заявки, которую правит рекламодатель. Сумму могла
 * вписать площадка, поэтому меняем её, только если сменилось то, из чего она
 * складывается: формат, договор или цена на новую дату. Нет цены на новую
 * дату — оставляем прежнюю сумму, а не обнуляем.
 */
export function amountChanges(
  format: PricedFormat,
  before: AmountBasis,
  after: AmountBasis,
): boolean {
  if (
    before.formatId !== after.formatId ||
    before.contractId !== after.contractId
  ) {
    return true
  }
  const next = basePrice(format, after.date)
  return next !== null && next !== basePrice(format, before.date)
}
