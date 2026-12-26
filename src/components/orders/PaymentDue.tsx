'use client'

import { useRef, useState, useTransition, type FormEvent } from 'react'
import { flushSync } from 'react-dom'
import { Pencil } from 'lucide-react'
import { setPaymentDue } from '@/app/actions/orders'
import { Button } from '@/components/ui/Button'
import { DatePicker } from '@/components/ui/DatePicker'
import { Field } from '@/components/ui/Field'
import { useToast } from '@/components/ui/Toast'
import { formatDay } from '@/lib/dates'
import { formatSum } from '@/lib/forms'
import type { OrderSummary } from '@/lib/orderPlan'
import { safeAction } from '@/lib/safeAction'

/** «Оплатить до» в карточке заказа: срок, просрочка и правка на месте. */
export function PaymentDue({
  orderId,
  due,
  summary: { late, lateDays },
  canEdit,
}: {
  orderId: string
  due: string | null
  summary: OrderSummary
  canEdit: boolean
}) {
  const toast = useToast()
  const [editing, setEditing] = useState(false)
  const [pending, start] = useTransition()
  const editButton = useRef<HTMLButtonElement>(null)
  const form = useRef<HTMLFormElement>(null)

  const open = () => {
    flushSync(() => setEditing(true))
    form.current?.querySelector('button')?.focus()
  }
  const close = () => {
    flushSync(() => setEditing(false))
    editButton.current?.focus()
  }
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const next = String(new FormData(e.currentTarget).get('paymentDue') ?? '')
    start(async () => {
      const failed = 'Не удалось сохранить срок. Попробуйте ещё раз.'
      const result = await safeAction(setPaymentDue(orderId, next), failed)
      if (result.ok) {
        toast.success(result.message ?? 'Сохранено')
        close()
      } else toast.error(result.error ?? failed)
    })
  }

  return (
    <div className="min-w-0">
      <dt className="eyebrow text-ink-muted">Оплатить до</dt>
      <dd className="mt-1 text-sm font-semibold text-ink">
        {editing ? (
          <form ref={form} onSubmit={submit} className="space-y-3">
            <Field
              label="Новый срок"
              hint="Без даты долг просрочкой не станет."
            >
              <DatePicker
                name="paymentDue"
                defaultValue={due ?? ''}
                clearable
              />
            </Field>
            <div className="flex gap-2">
              <Button type="submit" size="sm" disabled={pending}>
                {pending ? 'Сохраняем…' : 'Сохранить'}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={close}
                disabled={pending}
              >
                Отмена
              </Button>
            </div>
          </form>
        ) : (
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {due ? formatDay(due) : 'Срок не задан'}
            {late > 0 && (
              <span className="text-danger">
                просрочено {formatSum(late)}, {lateDays} дн.
              </span>
            )}
            {canEdit && (
              <button
                ref={editButton}
                type="button"
                onClick={open}
                aria-label="Изменить срок оплаты"
                className="inline-flex items-center gap-1 py-1 text-xs text-indigo-600 underline-offset-2 hover:underline focus-ring"
              >
                <Pencil size={13} aria-hidden="true" />
                Изменить
              </button>
            )}
          </span>
        )}
      </dd>
    </div>
  )
}
