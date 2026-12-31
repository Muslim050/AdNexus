import { cn } from '@/lib/cn'

/** Вкладка, как в прототипе: белая кнопка, выбранная — голубая с рамкой. */
export const tabLook = (on: boolean) =>
  cn(
    'flex min-h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-md border px-3.5 text-[13px] font-semibold transition-colors focus-ring',
    on
      ? 'border-indigo-200 bg-indigo-50 text-indigo-500'
      : 'border-line bg-surface text-ink-muted hover:border-indigo-200 hover:text-ink',
  )
