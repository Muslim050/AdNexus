'use client'

import { useTransition, type ReactNode } from 'react'
import { Button } from '@/components/ui/Button'
import { useToast } from '@/components/ui/Toast'
import type { FormState } from '@/lib/forms'
import { safeAction } from '@/lib/safeAction'

/** Кнопка действия с деньгами: одно нажатие, ответ — тостом. */
export function MoneyAction({
  action,
  label,
  failed,
  link,
  onDone,
  children,
}: {
  action: () => Promise<FormState>
  /** Для экранного диктора, если надпись без уточнения непонятна. */
  label?: string
  failed: string
  /** Ссылкой в строке, а не кнопкой. */
  link?: boolean
  /** Кнопка могла исчезнуть — сюда переводят фокус. */
  onDone: () => void
  children: ReactNode
}) {
  const toast = useToast()
  const [pending, start] = useTransition()
  const run = () =>
    start(async () => {
      const result = await safeAction(action(), failed)
      if (result.ok) {
        toast.success(result.message ?? 'Готово')
        onDone()
      } else toast.error(result.error ?? failed)
    })
  if (link) {
    return (
      <button
        type="button"
        onClick={run}
        disabled={pending}
        aria-label={label}
        className="py-1 font-semibold text-indigo-600 underline-offset-2 hover:underline focus-ring disabled:opacity-60"
      >
        {pending ? 'Возвращаем…' : children}
      </button>
    )
  }
  return (
    <Button
      size="sm"
      variant="secondary"
      onClick={run}
      disabled={pending}
      aria-label={label}
    >
      {pending ? 'Зачитываем…' : children}
    </Button>
  )
}
