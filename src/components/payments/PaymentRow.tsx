'use client'

import { useState, useTransition, type ReactNode } from 'react'
import { Trash2 } from 'lucide-react'
import { deletePayment } from '@/app/actions/payments'
import { useToast } from '@/components/ui/Toast'
import { cn } from '@/lib/cn'
import { formatSum } from '@/lib/forms'
import { safeAction } from '@/lib/safeAction'

const momentFmt = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'Asia/Tashkent',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
})

/** Строка истории поступлений. */
export function PaymentRow({
  index,
  paymentId,
  amount,
  payment,
  elsewhere = 0,
  canDelete,
  onDeleted,
  children,
}: {
  index: number
  paymentId: string
  amount: string
  payment: { paidAt: string; createdBy: string; comment: string }
  /** Сколько из этого же поступления ушло на другое. */
  elsewhere?: number
  canDelete: boolean
  /** Строка исчезает — фокус переводит список. */
  onDeleted: () => void
  /** Куда ушли деньги. */
  children?: ReactNode
}) {
  const toast = useToast()
  const [confirm, setConfirm] = useState(false)
  const [pending, start] = useTransition()

  const remove = () =>
    start(async () => {
      const result = await safeAction(
        deletePayment(paymentId),
        'Не удалось удалить поступление. Попробуйте ещё раз.',
      )
      if (result.ok) {
        toast.success(result.message ?? 'Удалено')
        onDeleted()
      } else toast.error(result.error ?? 'Не удалось удалить')
    })

  return (
    <li className="flex items-center gap-3 px-3 py-2.5">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center bg-success/10 font-mono text-[11px] font-bold text-success">
        {String(index).padStart(2, '0')}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-bold text-ink tnum">+ {formatSum(amount)}</p>
        <p className="text-xs text-ink-muted [overflow-wrap:anywhere] sm:truncate">
          {momentFmt.format(new Date(payment.paidAt))} · {payment.createdBy}
          {payment.comment && ` · ${payment.comment}`}
        </p>
        {children}
        {elsewhere > 0 && (
          <p
            role={confirm ? 'alert' : undefined}
            className={cn(
              'text-xs',
              confirm ? 'text-danger' : 'text-ink-muted',
            )}
          >
            {confirm
              ? `Удалится всё поступление: ещё ${formatSum(elsewhere)} уйдёт из других мест`
              : `Часть поступления: ещё ${formatSum(elsewhere)} — в других местах`}
          </p>
        )}
      </div>
      {canDelete &&
        (confirm ? (
          <span className="flex shrink-0 gap-1">
            <button
              type="button"
              onClick={() => setConfirm(false)}
              className="px-2 py-1 text-xs font-semibold text-ink-muted hover:text-ink"
            >
              Нет
            </button>
            <button
              type="button"
              onClick={remove}
              disabled={pending}
              className="bg-danger px-2 py-1 text-xs font-semibold text-white disabled:opacity-60"
            >
              {pending ? '…' : 'Удалить'}
            </button>
          </span>
        ) : (
          <button
            type="button"
            onClick={() => setConfirm(true)}
            aria-label="Удалить поступление"
            className="flex h-8 w-8 shrink-0 items-center justify-center text-ink-muted hover:bg-danger/8 hover:text-danger focus-ring"
          >
            <Trash2 size={15} />
          </button>
        ))}
    </li>
  )
}
