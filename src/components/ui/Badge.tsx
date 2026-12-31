import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'

// Бейдж — плашка в цвет статуса, без рамки.
const tones = {
  success: 'bg-[#e6f4ed] text-success',
  warning: 'bg-[#fff0d8] text-warning',
  danger: 'bg-[#fbe9e8] text-danger',
  indigo: 'bg-indigo-50 text-indigo-500',
  info: 'bg-indigo-50 text-info',
  muted: 'bg-[#edf1f5] text-ink-soft',
  lime: 'bg-lime-50 text-lime-600',
}

export type BadgeTone = keyof typeof tones

export function Badge({
  tone = 'muted',
  className,
  dot = false,
  children,
}: {
  tone?: BadgeTone
  className?: string
  dot?: boolean
  children: ReactNode
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-sm px-2 py-1 text-[11.5px] font-semibold leading-tight',
        tones[tone] ?? tones.muted,
        className,
      )}
    >
      {dot && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />}
      {children}
    </span>
  )
}
