'use client'

import {
  startTransition,
  useActionState,
  useState,
  type FormEvent,
} from 'react'
import { Receipt } from 'lucide-react'
import { addCost } from '@/app/actions/costs'
import { newRequestKey } from '@/components/orders/orderForm'
import { Button } from '@/components/ui/Button'
import { DatePicker } from '@/components/ui/DatePicker'
import { Field, Input } from '@/components/ui/Field'
import { FileDrop } from '@/components/ui/FileDrop'
import { FormError } from '@/components/ui/FormError'
import { MoneyInput } from '@/components/ui/MoneyInput'
import { SelectField } from '@/components/ui/SelectField'
import { useToast } from '@/components/ui/Toast'
import { COST_CATEGORIES, WHOLE_ORDER } from '@/lib/costs'
import { useDraftRef, useFocusFirstError } from '@/lib/draft'
import type { FormState } from '@/lib/forms'
import { safeAction } from '@/lib/safeAction'
import { todayTashkent } from '@/lib/week'

/** Новая затрата. Ключ формы живёт, пока она открыта: повтор второй не создаёт. */
export function CostForm({
  orderId,
  items,
  onDone,
}: {
  orderId: string
  items: { id: string; name: string }[]
  onDone: () => void
}) {
  const [requestKey] = useState(newRequestKey)
  const toast = useToast()
  const formRef = useDraftRef()
  const [state, action, pending] = useActionState<FormState, FormData>(
    async (prev, fd) => {
      const failed = navigator.onLine
        ? 'Сервер не ответил. Отправьте ещё раз: если затрата уже записана, второй не будет.'
        : 'Нет сети, затрата не внесена. Повторите, когда связь появится.'
      const result = await safeAction(addCost(prev, fd), failed)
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
      className="space-y-4 rounded-xl border border-indigo-200 bg-indigo-50/50 p-4"
    >
      <p className="flex items-center gap-2 text-sm font-semibold text-ink">
        <Receipt size={16} className="text-indigo-600" />
        Новая затрата
      </p>
      <p className="text-xs text-ink-muted">
        Только понесённые расходы на этот заказ, без зарплат и накладных.
      </p>
      <input type="hidden" name="requestKey" value={requestKey} />
      <input type="hidden" name="orderId" value={orderId} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Сумма, сум" required error={errors?.amount}>
          <MoneyInput name="amount" invalid={!!errors?.amount} autoFocus />
        </Field>
        <Field label="Дата расхода" required error={errors?.spentOn}>
          <DatePicker
            name="spentOn"
            defaultValue={todayTashkent()}
            max={todayTashkent()}
          />
        </Field>
        <Field label="Категория" required error={errors?.category}>
          <SelectField
            name="category"
            placeholder="Выберите"
            invalid={!!errors?.category}
            options={Object.entries(COST_CATEGORIES).map(([value, label]) => ({
              value,
              label,
            }))}
          />
        </Field>
        <Field label="На что">
          <SelectField
            name="itemId"
            defaultValue={WHOLE_ORDER}
            options={[
              { value: WHOLE_ORDER, label: 'Весь заказ' },
              ...items.map((i) => ({ value: i.id, label: i.name })),
            ]}
          />
        </Field>
        <Field label="Поставщик">
          <Input name="supplier" maxLength={200} />
        </Field>
        <Field label="Основание" required error={errors?.basis}>
          <Input
            name="basis"
            maxLength={300}
            placeholder="Например: акт № 12"
          />
        </Field>
      </div>
      <Field label="Документ">
        <FileDrop name="file" folder="costs" />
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
