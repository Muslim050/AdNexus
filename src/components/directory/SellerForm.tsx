'use client'

import { startTransition, useActionState, type FormEvent } from 'react'
import { saveSeller } from '@/app/actions/documents'
import { Button } from '@/components/ui/Button'
import { Field, Input, Textarea } from '@/components/ui/Field'
import { FormError } from '@/components/ui/FormError'
import { useToast } from '@/components/ui/Toast'
import type { SellerDetails } from '@/lib/data/documents'
import { useDraftRef, useFocusFirstError } from '@/lib/draft'
import type { FormState } from '@/lib/forms'
import { safeAction } from '@/lib/safeAction'

/** Реквизиты продавца для счетов, актов и спецификаций. */
export function SellerForm({ seller }: { seller: SellerDetails | null }) {
  const toast = useToast()
  const formRef = useDraftRef()
  const [state, action, pending] = useActionState<FormState, FormData>(
    async (prev, fd) => {
      const result = await safeAction(
        saveSeller(prev, fd),
        'Не удалось сохранить реквизиты. Попробуйте ещё раз.',
      )
      if (result.ok) toast.success(result.message ?? 'Сохранено')
      return result
    },
    {},
  )
  useFocusFirstError(formRef, state)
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
      className="max-w-2xl space-y-5 rounded-xl border border-line bg-surface p-5"
    >
      <Field label="Юр. лицо" required error={state.errors?.legalName}>
        <Input
          name="legalName"
          maxLength={300}
          defaultValue={seller?.legalName}
          aria-invalid={!!state.errors?.legalName}
        />
      </Field>
      <Field
        label="Реквизиты"
        required
        error={state.errors?.requisites}
        hint="Адрес, ИНН, расчётный счёт, банк. Напечатаются так, как здесь."
      >
        <Textarea
          name="requisites"
          rows={6}
          maxLength={2000}
          defaultValue={seller?.requisites}
        />
      </Field>
      <Field label="Кто подписывает" hint="Должность и имя — под документом.">
        <Input name="signer" maxLength={200} defaultValue={seller?.signer} />
      </Field>
      <Field
        label="Строка об НДС"
        hint="Печатается под итогом. По прайсу 2027 НДС не взимается."
      >
        <Input
          name="vatNote"
          maxLength={200}
          defaultValue={seller ? seller.vatNote : 'НДС не взимается'}
        />
      </Field>
      {state.error && <FormError>{state.error}</FormError>}
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {pending ? 'Сохраняем…' : 'Сохранить'}
        </Button>
      </div>
    </form>
  )
}
