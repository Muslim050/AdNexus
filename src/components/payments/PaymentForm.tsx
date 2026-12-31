'use client'

import {
  startTransition,
  useActionState,
  useState,
  type FormEvent,
} from 'react'
import { Wallet } from 'lucide-react'
import { newRequestKey } from '@/components/orders/orderForm'
import { Button } from '@/components/ui/Button'
import { DatePicker } from '@/components/ui/DatePicker'
import { FormError } from '@/components/ui/FormError'
import { Field, Input } from '@/components/ui/Field'
import { MoneyInput } from '@/components/ui/MoneyInput'
import { TimePicker } from '@/components/ui/TimePicker'
import { useToast } from '@/components/ui/Toast'
import { useDraftRef, useFocusFirstError } from '@/lib/draft'
import type { FormState } from '@/lib/forms'
import { safeAction } from '@/lib/safeAction'
import { todayTashkent } from '@/lib/week'

const nowTime = () =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Tashkent',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date())

/**
 * Новое поступление. Ключ формы живёт, пока она открыта: повтор после
 * потерянного ответа второй оплаты не создаёт.
 */
export function PaymentForm({
  action: send,
  target,
  title = 'Новое поступление',
  note = 'Больше остатка — лишнее уйдёт в аванс договора.',
  onDone,
}: {
  action: (prev: FormState, fd: FormData) => Promise<FormState>
  /** За что платят — уходит скрытыми полями. */
  target: Record<string, string>
  title?: string
  note?: string
  onDone: () => void
}) {
  const [requestKey] = useState(newRequestKey)
  const toast = useToast()
  const formRef = useDraftRef()
  const [state, action, pending] = useActionState<FormState, FormData>(
    async (prev, fd) => {
      const failed = navigator.onLine
        ? 'Сервер не ответил. Отправьте ещё раз: если оплата уже записана, второй не будет.'
        : 'Нет сети, оплата не внесена. Повторите, когда связь появится.'
      const result = await safeAction(send(prev, fd), failed)
      if (result.ok) {
        toast.success(result.message ?? 'Внесено')
        onDone()
      }
      return result
    },
    {},
  )
  useFocusFirstError(formRef, state)
  const errors = state.errors

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const fd = new FormData(e.currentTarget)
    startTransition(() => action(fd))
  }

  return (
    <form
      ref={formRef}
      onSubmit={submit}
      noValidate
      className="mb-3 space-y-4 rounded-xl border border-indigo-200 bg-indigo-50/50 p-4"
    >
      <p className="flex items-center gap-2 text-sm font-semibold text-ink">
        <Wallet size={16} className="text-indigo-600" />
        {title}
      </p>
      <p className="text-xs text-ink-muted">{note}</p>
      <input type="hidden" name="requestKey" value={requestKey} />
      {Object.entries(target).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <Field label="Сумма, сум" required error={errors?.amount}>
        {/* Сумму вводят сами: остаток не подставляем, чтобы не внести лишнее. */}
        <MoneyInput name="amount" invalid={!!errors?.amount} autoFocus />
      </Field>
      <div className="grid gap-4 sm:grid-cols-[1fr_130px]">
        <Field label="Дата оплаты" required error={errors?.date}>
          <DatePicker name="date" defaultValue={todayTashkent()} />
        </Field>
        <Field label="Время" required error={errors?.time}>
          <TimePicker name="time" defaultValue={nowTime()} step={1} />
        </Field>
      </div>
      <Field label="Комментарий">
        <Input name="comment" placeholder="Например: предоплата 50 %" />
      </Field>
      {state.error && <FormError>{state.error}</FormError>}
      <div className="flex justify-end gap-2">
        <Button
          variant="secondary"
          size="sm"
          onClick={onDone}
          disabled={pending}
        >
          Отмена
        </Button>
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? 'Вносим…' : 'Внести'}
        </Button>
      </div>
    </form>
  )
}
