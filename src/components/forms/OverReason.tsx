'use client'

import { useState } from 'react'
import { Field, Textarea } from '@/components/ui/Field'

/**
 * Почему бронь сверх правил канала. О правилах знает только сервер, поэтому
 * поле появляется с его ответом — и остаётся до закрытия формы: следующий
 * ответ может быть про другое поле, а причина уже написана.
 */
export function OverReason({ error }: { error?: string }) {
  const [asked, setAsked] = useState(false)
  if (error && !asked) setAsked(true)
  if (!asked) return null
  return (
    <Field
      label="Почему сверх правил канала"
      hint="Останется в истории брони, если правила канала превышены. Рекламодатель её не видит."
      error={error}
    >
      <Textarea name="overReason" rows={2} maxLength={500} />
    </Field>
  )
}
