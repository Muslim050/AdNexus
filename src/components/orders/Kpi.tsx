import { cn } from '@/lib/cn'

/** Плитка с цифрой над списком: подпись, значение, пояснение. */
export function Kpi({
  label,
  value,
  note,
  alert,
}: {
  label: string
  value: string
  note: string
  alert?: boolean
}) {
  return (
    // На телефоне — строкой: подпись и цифра, чтобы список начинался выше.
    <div
      className={cn(
        'rounded-xl border px-4 py-2.5 sm:py-3.5',
        alert ? 'border-warning/30 bg-[#fff3df]' : 'border-line bg-surface',
      )}
    >
      <span className="flex min-w-0 items-center justify-between gap-3 sm:block">
        <span className="block text-xs text-ink-muted">{label}</span>
        <span className="block shrink-0 whitespace-nowrap font-display text-[17px] font-bold leading-snug text-ink tnum sm:mt-0.5 sm:truncate sm:text-[24px]">
          {value}
        </span>
        <span className="mt-1 hidden text-xs text-ink-muted sm:block">
          {note}
        </span>
      </span>
    </div>
  )
}
