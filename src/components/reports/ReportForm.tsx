'use client'

import {
  startTransition,
  useActionState,
  useEffect,
  useState,
  type FormEvent,
} from 'react'
import { FileChartColumn } from 'lucide-react'
import { createReport } from '@/app/actions/clientReports'
import { newRequestKey } from '@/components/orders/orderForm'
import { Button } from '@/components/ui/Button'
import { DatePicker } from '@/components/ui/DatePicker'
import { Field, Textarea } from '@/components/ui/Field'
import { FormError } from '@/components/ui/FormError'
import { SelectField } from '@/components/ui/SelectField'
import { SwitchRow } from '@/components/ui/Switch'
import { useToast } from '@/components/ui/Toast'
import { DEFAULT_REPORT_DAYS, REPORT_DAYS } from '@/lib/clientReport'
import type { ReportTarget } from '@/lib/data/clientReports'
import { useDraftRef, useFocusFirstError } from '@/lib/draft'
import type { FormState } from '@/lib/forms'
import { safeAction } from '@/lib/safeAction'

/** Новый отчёт клиенту. Ключ живёт, пока форма открыта: повтор второй не создаст. */
export function ReportForm({
  target,
  agencyName,
  onDone,
  onCancel,
}: {
  target: ReportTarget
  agencyName?: string | null
  onDone: () => void
  onCancel: () => void
}) {
  const [requestKey] = useState(newRequestKey)
  const toast = useToast()
  const formRef = useDraftRef()
  const [state, action, pending] = useActionState<FormState, FormData>(
    async (prev, fd) => {
      const failed = navigator.onLine
        ? 'Сервер не ответил. Отправьте ещё раз: если отчёт уже создан, второго не будет.'
        : 'Нет сети, отчёт не создан. Повторите, когда связь появится.'
      const result = await safeAction(createReport(prev, fd), failed)
      if (result.ok) {
        toast.success(result.message ?? 'Отчёт создан')
        onDone()
      }
      return result
    },
    {},
  )
  useFocusFirstError(formRef, state)
  const errors = state.errors

  // Кнопка, открывшая форму, исчезла — фокус на первое поле.
  useEffect(() => {
    formRef.current
      ?.querySelector<HTMLElement>('button, select, textarea')
      ?.focus()
  }, [formRef])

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
        <FileChartColumn size={16} className="text-indigo-600" />
        Новый отчёт
      </p>
      <p className="text-xs text-ink-muted">
        Данные запомнятся на сейчас и потом не изменятся. Заявки, комментарии и
        имена сотрудников в отчёт не попадают.
      </p>
      <input type="hidden" name="requestKey" value={requestKey} />
      {Object.entries(target).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      {'contractId' in target && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="С даты"
            error={errors?.from}
            hint="Без дат — весь договор."
          >
            <DatePicker name="from" clearable invalid={!!errors?.from} />
          </Field>
          <Field label="По дату" error={errors?.to}>
            <DatePicker name="to" clearable invalid={!!errors?.to} />
          </Field>
        </div>
      )}
      <Field label="Ссылка действует" error={errors?.days}>
        <SelectField
          name="days"
          defaultValue={String(DEFAULT_REPORT_DAYS)}
          options={REPORT_DAYS.map((d) => ({
            value: String(d),
            label: d === 365 ? 'Год' : `${d} дней`,
          }))}
        />
      </Field>
      <Field label="Примечание для клиента">
        <Textarea
          name="note"
          rows={3}
          maxLength={1000}
          placeholder="Например: почему публикация не вышла и когда замена"
        />
      </Field>
      <SwitchRow
        name="withMoney"
        label="Показать суммы"
        hint={`Стоимость, оплачено и остаток увидит каждый, у кого есть ссылка.${
          agencyName
            ? ` Это условия агентства ${agencyName}: бренду такую ссылку не отправляйте.`
            : ''
        }`}
      />
      {state.error && <FormError>{state.error}</FormError>}
      <div className="flex justify-end gap-2">
        <Button
          variant="secondary"
          size="sm"
          onClick={onCancel}
          disabled={pending}
        >
          Отмена
        </Button>
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? 'Создаём…' : 'Создать отчёт'}
        </Button>
      </div>
    </form>
  )
}
