import Link from 'next/link'
import { Badge } from '@/components/ui/Badge'
import type { CalendarSlot } from '@/components/calendar/types'
import { CLEARANCE, clearanceNotes, type Clearance } from '@/lib/clearance'

/** Допуск в карточке брони: можно ли выпускать и почему нет. */
export function SlotClearance({
  slot,
  clearance,
  started,
}: {
  slot: Pick<CalendarSlot, 'contractId' | 'moneyHidden'>
  clearance: Clearance
  /** Время выхода прошло: допуск — на то время, а не на сейчас. */
  started: boolean
}) {
  const { label, tone } = CLEARANCE[clearance.state]
  const blocked = clearance.state === 'blocked'
  const notes = clearanceNotes(clearance)
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <Badge tone={tone} dot>
          {label}
        </Badge>
        {started && (
          <span className="text-[13px] text-ink-soft">
            на время выхода по плану
          </span>
        )}
      </div>
      {notes.map((note) => (
        <p key={note} className="text-sm text-ink">
          {note}
        </p>
      ))}
      {blocked && !started && (
        <p className="text-[13px] text-ink-soft">
          Выпускать публикацию нельзя
          {slot.moneyHidden && ': уточните у менеджера клиента'}.
        </p>
      )}
      {notes.length > 0 && !slot.moneyHidden && slot.contractId && (
        <Link
          href={`/orders/finance/${slot.contractId}`}
          className="inline-block text-[13px] font-semibold text-indigo-600 underline-offset-2 hover:underline focus-ring"
        >
          Открыть договор в «Финансах»
        </Link>
      )}
    </>
  )
}
