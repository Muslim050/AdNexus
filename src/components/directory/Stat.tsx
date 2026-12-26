/** Ячейка с показателем в карточке справочника. */
export function Stat({
  label,
  value,
  note,
  wide,
}: {
  label: string
  value: string
  /** Строкой ниже: например, цена, которая начнёт действовать позже. */
  note?: string
  wide?: boolean
}) {
  return (
    <div
      className={
        wide ? 'col-span-2 bg-paper/70 px-3 py-2.5' : 'bg-surface px-3 py-2.5'
      }
    >
      <dt className="eyebrow text-ink-muted">{label}</dt>
      <dd
        className={
          wide
            ? 'mt-0.5 font-display text-[17px] font-bold text-ink tnum'
            : 'mt-0.5 text-sm font-semibold text-ink tnum'
        }
      >
        {value}
        {note && (
          <span className="mt-0.5 block font-sans text-xs font-normal text-ink-muted">
            {note}
          </span>
        )}
      </dd>
    </div>
  )
}
