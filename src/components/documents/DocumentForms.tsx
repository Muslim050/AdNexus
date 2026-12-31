'use client'

import {
  startTransition,
  useActionState,
  useEffect,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react'
import { FileText } from 'lucide-react'
import { issueDocument, signDocument } from '@/app/actions/documents'
import { newRequestKey } from '@/components/orders/orderForm'
import { Button } from '@/components/ui/Button'
import { DatePicker } from '@/components/ui/DatePicker'
import { Field, Textarea } from '@/components/ui/Field'
import { FileDrop } from '@/components/ui/FileDrop'
import { FormError } from '@/components/ui/FormError'
import { MoneyInput } from '@/components/ui/MoneyInput'
import { SelectField } from '@/components/ui/SelectField'
import { useToast } from '@/components/ui/Toast'
import type { DocumentRow } from '@/lib/data/documents'
import { DOC_KINDS, isDocKind, type DocKind } from '@/lib/documents'
import { useDraftRef, useFocusFirstError } from '@/lib/draft'
import { formatSum, type FormState } from '@/lib/forms'
import { safeAction } from '@/lib/safeAction'

const ABOUT: Record<DocKind, string> = {
  invoice: 'Все позиции заказа и сумма к оплате.',
  act: 'Только вышедшие публикации и выполненные услуги, которых нет в других актах.',
  spec: 'Все позиции заказа с датами выхода. Приложение к договору.',
}

/** Форма под списком: отправка, ошибки и «Отмена» у обеих одинаковые. */
function InlineForm({
  action,
  failed,
  title,
  submitLabel,
  topic = '',
  onDone,
  onCancel,
  children,
}: {
  action: (prev: FormState, fd: FormData) => Promise<FormState>
  /** Ответа нет — что могло случиться. */
  failed: string
  title: string
  submitLabel: string
  /** О чём форма сейчас: сменили — прежний отказ уже не про неё. */
  topic?: string
  onDone: () => void
  onCancel: () => void
  children: (errors: FormState['errors']) => ReactNode
}) {
  const toast = useToast()
  const formRef = useDraftRef()
  const [waitUpload, setWaitUpload] = useState(false)
  const [sent, setSent] = useState(topic)
  const [state, send, pending] = useActionState<FormState, FormData>(
    async (prev, fd) => {
      const result = await safeAction(
        action(prev, fd),
        navigator.onLine
          ? failed
          : 'Нет сети, ничего не сохранено. Повторите, когда связь появится.',
      )
      if (result.ok) {
        toast.success(result.message ?? 'Сохранено')
        onDone()
      }
      return result
    },
    {},
  )
  useFocusFirstError(formRef, state)
  // Кнопка, открывшая форму, исчезла — фокус на первое поле.
  useEffect(() => {
    formRef.current
      ?.querySelector<HTMLElement>(
        'button, select, input:not([type=hidden]), textarea',
      )
      ?.focus()
  }, [formRef])

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    // Файл ещё грузится — его описания в форме пока нет.
    const uploading = !!e.currentTarget.querySelector('[data-uploading]')
    setWaitUpload(uploading)
    if (uploading) return
    setSent(topic)
    const fd = new FormData(e.currentTarget)
    startTransition(() => send(fd))
  }
  return (
    <form
      ref={formRef}
      onSubmit={submit}
      noValidate
      className="space-y-4 rounded-xl border border-indigo-200 bg-indigo-50/50 p-4"
    >
      <p className="flex items-center gap-2 text-sm font-semibold text-ink">
        <FileText size={16} className="text-indigo-600" />
        {title}
      </p>
      {children(state.errors)}
      {waitUpload && (
        <FormError tone="warning">
          Дождитесь окончания загрузки файла.
        </FormError>
      )}
      {state.error && sent === topic && <FormError>{state.error}</FormError>}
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
          {pending ? 'Сохраняем…' : submitLabel}
        </Button>
      </div>
    </form>
  )
}

/** Новый документ заказа или новая версия `base`. */
export function IssueForm({
  orderId,
  left,
  base,
  onDone,
  onCancel,
}: {
  orderId: string
  /** Сколько по заказу осталось оплатить: столько и предлагаем в счёте. */
  left: number
  base: DocumentRow | null
  onDone: () => void
  onCancel: () => void
}) {
  const [requestKey] = useState(newRequestKey)
  const [kind, setKind] = useState<DocKind>(base?.kind ?? 'invoice')
  const amount = base?.toPay ?? (left > 0 ? left : '')
  return (
    <InlineForm
      action={issueDocument}
      topic={kind}
      failed="Сервер не ответил. Отправьте ещё раз: если документ уже создан, второго не будет."
      title={
        base ? `${base.title}: версия ${base.version + 1}` : 'Новый документ'
      }
      submitLabel="Создать"
      onDone={onDone}
      onCancel={onCancel}
    >
      {(errors) => (
        <>
          <p className="text-xs text-ink-muted">
            Данные запомнятся на сейчас и потом не изменятся.
            {base &&
              ' Прежняя версия останется в списке с пометкой «Заменён», номер тот же.'}
          </p>
          <input type="hidden" name="requestKey" value={requestKey} />
          <input type="hidden" name="orderId" value={orderId} />
          <input type="hidden" name="replaces" value={base?.id ?? ''} />
          {base ? (
            <input type="hidden" name="kind" value={kind} />
          ) : (
            <Field label="Документ" error={errors?.kind} hint={ABOUT[kind]}>
              <SelectField
                name="kind"
                value={kind}
                onChange={(v) => {
                  if (isDocKind(v)) setKind(v)
                }}
                options={Object.entries(DOC_KINDS).map(([value, label]) => ({
                  value,
                  label,
                }))}
              />
            </Field>
          )}
          {kind === 'invoice' && (
            <Field
              label="К оплате, сум"
              required
              error={errors?.toPay}
              hint={
                left > 0
                  ? `Осталось оплатить ${formatSum(left)}. Для предоплаты впишите меньше.`
                  : 'Заказ уже оплачен.'
              }
            >
              <MoneyInput
                name="toPay"
                defaultValue={String(amount)}
                invalid={!!errors?.toPay}
              />
            </Field>
          )}
          {kind === 'act' && (
            <Field
              label="По дату"
              error={errors?.until}
              hint="Например, конец месяца. Без даты — всё, что уже сделано."
            >
              <DatePicker
                name="until"
                clearable
                defaultValue={base?.until ?? ''}
                invalid={!!errors?.until}
              />
            </Field>
          )}
          <Field label="Примечание в документе">
            <Textarea
              name="note"
              rows={2}
              maxLength={1000}
              defaultValue={base?.note ?? ''}
            />
          </Field>
        </>
      )}
    </InlineForm>
  )
}

/** Подписанный скан к документу. */
export function SignForm({
  doc,
  onDone,
  onCancel,
}: {
  doc: DocumentRow
  onDone: () => void
  onCancel: () => void
}) {
  return (
    <InlineForm
      action={signDocument}
      failed="Сервер не ответил. Обновите страницу: скан мог уже сохраниться."
      title={`${doc.title}: подписанный скан`}
      submitLabel="Приложить"
      onDone={onDone}
      onCancel={onCancel}
    >
      {(errors) => (
        <>
          <input type="hidden" name="id" value={doc.id} />
          <Field label="Скан с подписями" required error={errors?.file}>
            <FileDrop
              name="file"
              folder="documents"
              invalid={!!errors?.file}
              autoFocus
            />
          </Field>
        </>
      )}
    </InlineForm>
  )
}
