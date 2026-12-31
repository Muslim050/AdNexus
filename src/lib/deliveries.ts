import { isUuid } from './packages'

const BRAND = 'brand:'
const NO_BRAND = `${BRAND}none`

/** Что открыто в «Размещениях»: заказ или одиночные брони бренда. */
export const brandKey = (id: string | null) => (id ? BRAND + id : NO_BRAND)

export function parseDeliveryKey(
  key: string,
): { orderId: string } | { brandId: string | null } | null {
  if (key === NO_BRAND) return { brandId: null }
  if (key.startsWith(BRAND)) {
    const id = key.slice(BRAND.length)
    return isUuid(id) ? { brandId: id } : null
  }
  return isUuid(key) ? { orderId: key } : null
}

/** Без выбора открываем то, где ждут факта, а иначе — самое новое. */
export const defaultDelivery = <T extends { waiting: number }>(
  options: readonly T[],
): T | null => options.find((o) => o.waiting > 0) ?? options[0] ?? null

/** Фильтры таблицы: раньше она жила по адресу самого раздела. */
const LIST_PARAMS = ['month', 'verdict', 'stat', 'brand', 'contract'] as const

/** Куда вести старую ссылку на таблицу; null — это не она. */
export function oldListHref(
  sp: Record<string, string | string[] | undefined>,
): string | null {
  if (sp.order || !LIST_PARAMS.some((k) => sp[k])) return null
  const next = new URLSearchParams()
  for (const k of [...LIST_PARAMS, 'page']) {
    const v = sp[k]
    const one = Array.isArray(v) ? v[0] : v
    if (one) next.set(k, one)
  }
  return `/facts/list?${next}`
}
