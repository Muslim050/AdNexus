'use client'

import { startTransition, useActionState, type FormEvent } from 'react'
import { saveImpressions } from '@/app/actions/facts'
import type { CalendarSlot } from '@/components/calendar/types'
import { Button } from '@/components/ui/Button'
import { DatePicker } from '@/components/ui/DatePicker'
import { Field, Input } from '@/components/ui/Field'
import { FormError } from '@/components/ui/FormError'
import { MoneyInput } from '@/components/ui/MoneyInput'
import { useToast } from '@/components/ui/Toast'
import { markSaved, useDraftRef, useFocusFirstError } from '@/lib/draft'
import type { FormState } from '@/lib/forms'
import { safeAction } from '@/lib/safeAction'
import { todayTashkent } from '@/lib/week'

/** Показы вышедшей публикации отдельно от остального факта. */
export function StatForm({
  slot,
  onDone,
}: {
  slot: CalendarSlot
  onDone: () => void
}) {
  const { fact } = slot
  const [stat] = slot.stats
  const toast = useToast()
  const formRef = useDraftRef()
  const [state, action, pending] = useActionState<FormState, FormData>(
    async (prev, fd) => {
      const result = await safeAction(
        saveImpressions(prev, fd),
        'Не удалось сохранить показы. Попробуйте ещё раз.',
      )
      if (result.ok) {
        toast.success(result.message ?? 'Показы сохранены')
        markSaved(formRef.current)
        onDone()
      }
      return result
    },
    {},
  )
  useFocusFirstError(formRef, state)
  const errors = state.errors
  const plan = fact?.planImpressions ?? slot.planImpressions

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const fd = new FormData(e.currentTarget)
    startTransition(() => action(fd))
  }

  return (
    <form ref={formRef} onSubmit={submit} noValidate className="space-y-3">
      <input type="hidden" name="bookingId" value={slot.id} />
      <div className="grid gap-4 sm:grid-cols-3">
        <Field
          label="Просмотры"
          hint={plan ? `По плану ${plan.toLocaleString('ru-RU')}.` : undefined}
          error={errors?.impressions}
        >
          <MoneyInput
            name="impressions"
            decimals={0}
            placeholder=""
            defaultValue={
              fact?.impressions != null ? String(fact.impressions) : ''
            }
            invalid={!!errors?.impressions}
          />
        </Field>
        <Field label="Дата замера" error={errors?.measuredOn}>
          <DatePicker
            name="measuredOn"
            defaultValue={stat?.measuredOn ?? todayTashkent()}
          />
        </Field>
        <Field
          label="Источник"
          hint="Например, статистика канала."
          error={errors?.source}
        >
          <Input
            name="source"
            maxLength={200}
            autoComplete="off"
            defaultValue={stat?.source}
            aria-invalid={!!errors?.source || undefined}
          />
        </Field>
      </div>
      {state.error && <FormError>{state.error}</FormError>}
      <Button type="submit" size="sm" variant="secondary" disabled={pending}>
        {pending ? 'Сохраняем…' : 'Сохранить показы'}
      </Button>
    </form>
  )
}
