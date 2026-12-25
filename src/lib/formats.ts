/** slot — публикация со временем выхода, service — услуга без слота. */
export type FormatKind = 'slot' | 'service'

export const FORMAT_KIND: Record<FormatKind, string> = {
  slot: 'Публикация со временем выхода',
  service: 'Услуга без времени выхода',
}

export const isFormatKind = (value: unknown): value is FormatKind =>
  value === 'slot' || value === 'service'

/**
 * Можно ли занять форматом один слот. Услуге время не нужно, а у серии
 * («10 выходов») цена за все выходы сразу — одной бронью её не продать.
 */
export const isSingleSlot = (f: { kind: FormatKind; slotsPerUnit: number }) =>
  f.kind === 'slot' && f.slotsPerUnit === 1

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
