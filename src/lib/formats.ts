/** slot — публикация со временем выхода, service — услуга без слота. */
export type FormatKind = 'slot' | 'service'

export const FORMAT_KIND: Record<FormatKind, string> = {
  slot: 'Публикация со временем выхода',
  service: 'Услуга без времени выхода',
}

export const isFormatKind = (value: unknown): value is FormatKind =>
  value === 'slot' || value === 'service'

interface SaleRules {
  kind: FormatKind
  slotsPerUnit: number
  packageOnly: boolean
}

/**
 * Можно ли продать формат одной бронью. Услуге время не нужно, у серии
 * («10 выходов») цена за все выходы сразу, а анонс продают только в пакете.
 */
export const isSingleSlot = (f: SaleRules) =>
  f.kind === 'slot' && f.slotsPerUnit === 1 && !f.packageOnly

/**
 * Почему форматом нельзя занять слот; null — можно. Бронь, которая уже на нём
 * стоит (`currentId`), править разрешаем.
 */
export function formatRefusal(
  format: (SaleRules & { id: string; isActive: boolean }) | undefined,
  currentId?: string,
): string | null {
  if (!format) return 'Формат не найден'
  if (format.id === currentId) return null
  if (!format.isActive) return 'Формат не найден'
  if (isSingleSlot(format)) return null
  if (format.packageOnly) {
    return 'Формат продаётся только в составе пакета — отдельно его не забронировать'
  }
  return format.kind === 'service'
    ? 'Это услуга без времени выхода — слот для неё не бронируют'
    : `В этой позиции выходов: ${format.slotsPerUnit} — одним слотом её не забронировать`
}

/** Название внутри группы канала — без повтора самого канала. */
export const nameInChannel = (f: { name: string; channel: string | null }) =>
  f.channel && f.name.startsWith(`${f.channel} — `)
    ? f.name.slice(f.channel.length + 3)
    : f.name

export interface FormatGroup<T> {
  label: string
  formats: T[]
}

/** Форматы группами: по каналу, без него — по разделу прайса. */
export function groupByChannel<
  T extends { channel: string | null; category: string },
>(formats: T[]): FormatGroup<T>[] {
  const groups = new Map<string, T[]>()
  for (const f of formats) {
    const label = f.channel || f.category || 'Другие форматы'
    groups.set(label, [...(groups.get(label) ?? []), f])
  }
  return [...groups].map(([label, list]) => ({ label, formats: list }))
}
