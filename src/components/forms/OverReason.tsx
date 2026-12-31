'use client'

import { useState } from 'react'
import { Field, Textarea } from '@/components/ui/Field'

/**
 * Почему бронь сверх правил канала. О правилах знает только сервер, поэтому
 * поле появляется с его ответом — и остаётся до закрытия формы: следующий
 * ответ может быть про другое поле, а причина уже написана. `ask` — о нарушении
 * узнали ещё до отправки.
 */
export function OverReason({ error, ask }: { error?: string; ask?: boolean }) {
  const [asked, setAsked] = useState(false)
  if ((error || ask) && !asked) setAsked(true)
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
