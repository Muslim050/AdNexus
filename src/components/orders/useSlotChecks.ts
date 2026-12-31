import type { ContractChoice } from '@/components/calendar/BookingFields'
import { bookingRule } from '@/lib/deadline'
import { plannedAt } from '@/lib/facts'
import { useNow } from '@/lib/useNow'

/** Проверки дат заказа по ходу ввода: дедлайн и срок договора. */
export function useSlotChecks(
  slots: { date: string; time: string }[],
  contract: ContractChoice | undefined,
) {
  const now = useNow()
  const clock = now && plannedAt(now.date, now.time)
  const lateCount = slots.filter(
    (s) =>
      clock &&
      s.date &&
      bookingRule({ slot: s, previous: null, staff: true, now: clock })
        .needsReason,
  ).length
  return {
    /** Сейчас по Ташкенту; null — на сервере. */
    clock,
    late: lateCount > 0,
    lateCount,
    outOfTerm:
      !!contract &&
      slots.some(
        ({ date }) =>
          date &&
          ((contract.startDate && date < contract.startDate) ||
            (contract.endDate && date > contract.endDate)),
      ),
  }
}
