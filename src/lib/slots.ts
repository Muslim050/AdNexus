import { bookingWindow } from './deadline'
import { isSingleSlot, type FormatKind } from './formats'

/** Время карточек «Слотов», как в прототипе; занятое другое — рядом с ним. */
export const SLOT_TIMES = [
  '09:00',
  '10:00',
  '12:00',
  '14:00',
  '16:00',
  '18:00',
  '20:00',
]

/** Карточки дня: обычное время и то, на которое уже стоят брони. */
export const slotTimes = (booked: { time: string }[]) =>
  [...new Set([...SLOT_TIMES, ...booked.map((b) => b.time)])].sort()

interface PlaceFormat {
  id: string
  name: string
  channel: string | null
  kind: FormatKind
  slotsPerUnit: number
  packageOnly: boolean
  isActive: boolean
}

/** Площадка: канал со своими форматами или формат, у которого канала нет. */
export interface Place<T> {
  label: string
  formats: T[]
}

/**
 * Площадки, на которые можно поставить публикацию; каналы — первыми.
 * `single` — только форматы, которые продаются одной бронью: заявкой другие не
 * оформить.
 */
export function placesOf<T extends PlaceFormat>(
  formats: T[],
  single = false,
): Place<T>[] {
  const channels = new Map<string, T[]>()
  const alone: Place<T>[] = []
  for (const f of formats) {
    if (f.kind !== 'slot' || !f.isActive || f.packageOnly) continue
    if (single && !isSingleSlot(f)) continue
    if (f.channel) {
      channels.set(f.channel, [...(channels.get(f.channel) ?? []), f])
    } else alone.push({ label: f.name, formats: [f] })
  }
  return [
    ...[...channels].map(([label, list]) => ({ label, formats: list })),
    ...alone,
  ]
}

/** Площадка и формат из адреса; чужой или снятый id — первые по списку. */
export function chosenPlace<T extends { id: string }>(
  places: Place<T>[],
  id: unknown,
): { place: Place<T>; format: T } | null {
  for (const place of places) {
    const format = place.formats.find((f) => f.id === id)
    if (format) return { place, format }
  }
  return places.length
    ? { place: places[0], format: places[0].formats[0] }
    : null
}

/** Чем свободное время не проходит правила канала. */
export interface SlotCheck {
  /** Не поставить и с причиной: канал закрыт, а клиенту — любое правило. */
  blocked: boolean
  text: string
}

/** over — сверх правил канала, но сотрудник может с причиной. */
export type SlotState = 'busy' | 'past' | 'blocked' | 'late' | 'over' | 'free'

export function slotState({
  date,
  time,
  taken,
  check,
  now,
}: {
  date: string
  time: string
  taken: boolean
  check: SlotCheck | undefined
  now: Date
}): SlotState {
  if (taken) return 'busy'
  const window = bookingWindow({ date, time }, now)
  if (window === 'past') return 'past'
  if (check?.blocked) return 'blocked'
  if (window === 'late') return 'late'
  return check ? 'over' : 'free'
}

/** Можно ли выбрать время: после дедлайна клиенту отвечает менеджер. */
export const canPick = (state: SlotState, staff: boolean) =>
  state === 'free' || (staff && (state === 'late' || state === 'over'))
