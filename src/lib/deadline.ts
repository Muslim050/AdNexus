import { plannedAt } from './facts'

/** За сколько минут до выхода закрывается обычная бронь. */
export const LEAD_MINUTES = 180

/** open — обычная бронь, late — дедлайн прошёл, past — время уже наступило. */
export type BookingWindow = 'open' | 'late' | 'past'

interface Slot {
  date: string
  time: string
}

/** Момент, с которого обычная бронь закрыта. */
export const deadlineAt = ({ date, time }: Slot) =>
  new Date(plannedAt(date, time).getTime() - LEAD_MINUTES * 60_000)

/** Ровно в дедлайн обычная бронь уже закрыта. */
export function bookingWindow(slot: Slot, now: Date): BookingWindow {
  if (now >= plannedAt(slot.date, slot.time)) return 'past'
  return now >= deadlineAt(slot) ? 'late' : 'open'
}

/**
 * Можно ли поставить бронь на это время. Правка без сдвига времени правилом
 * не проверяется. Сотрудник обходит дедлайн и переносит бронь с причиной,
 * рекламодатель после дедлайна не бронирует и не меняет формат: другой
 * формат — это другой слот.
 */
export function bookingRule({
  slot,
  previous,
  formatChanged = false,
  staff,
  now,
}: {
  slot: Slot
  /** Прежнее время брони; у новой — null. */
  previous: Slot | null
  formatChanged?: boolean
  staff: boolean
  now: Date
}): {
  window: BookingWindow
  moved: boolean
  needsReason: boolean
  blocked: boolean
} {
  const window = bookingWindow(slot, now)
  const moved =
    !!previous && (previous.date !== slot.date || previous.time !== slot.time)
  if (previous && !moved) {
    return {
      window,
      moved,
      needsReason: false,
      blocked: !staff && formatChanged && window !== 'open',
    }
  }
  return {
    window,
    moved,
    needsReason: staff && (moved || window !== 'open'),
    blocked: !staff && window !== 'open',
  }
}
