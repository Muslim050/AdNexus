'use client'

import {
  startTransition,
  useActionState,
  useRef,
  useState,
  type FormEvent,
} from 'react'
import { Check, Undo2, Upload } from 'lucide-react'
import { reviewMaterial, uploadMaterial } from '@/app/actions/materials'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Field, Textarea } from '@/components/ui/Field'
import { FileCard, FileDrop, FileLink } from '@/components/ui/FileDrop'
import { FormError } from '@/components/ui/FormError'
import { useToast } from '@/components/ui/Toast'
import { formatMoment } from '@/lib/dates'
import { useDraftRef, useFocusFirstError } from '@/lib/draft'
import type { FormState } from '@/lib/forms'
import {
  MATERIAL_STATE,
  latestMaterial,
  materialLocked,
  materialState,
  type MaterialVersion,
} from '@/lib/materials'
import type { CalendarSlot } from './types'

type Mode = 'view' | 'upload' | 'return'

/**
 * Материал брони: последняя версия, согласование и прошлые версии. Новая
 * загрузка снова ждёт согласования; после выхода материал не меняют.
 */
export function MaterialBlock({
  slot,
  canReview,
  canUpload,
}: {
  slot: CalendarSlot
  canReview: boolean
  canUpload: boolean
}) {
  const [mode, setMode] = useState<Mode>('view')
  // После действия кнопка исчезает — фокус переводим на строку состояния.
  const statusRef = useRef<HTMLDivElement>(null)
  const latest = latestMaterial(slot.materials)
  const state = materialState(slot.materials)
  const older = slot.materials.filter((m) => m.id !== latest?.id)
  const locked = materialLocked(slot.fact)

  // «Отмена» возвращает фокус на кнопку, которая открыла форму.
  const [cancelled, setCancelled] = useState<Mode>('view')
  const cancel = () => {
    setCancelled(mode)
    setMode('view')
  }

  const done = () => {
    setCancelled('view')
    setMode('view')
    statusRef.current?.focus()
  }

  return (
    <div className="space-y-3">
      <div
        ref={statusRef}
        tabIndex={-1}
        className="flex flex-wrap items-center gap-x-3 gap-y-1.5 focus-ring"
      >
        <Badge tone={MATERIAL_STATE[state].tone} dot>
          {MATERIAL_STATE[state].label}
        </Badge>
        {latest && (
          <span className="text-[13px] text-ink-soft">
            Версия {latest.version} · {latest.createdBy},{' '}
            {formatMoment(latest.createdAt)}
          </span>
        )}
      </div>

      {latest && (
        <FileCard label={`Версия ${latest.version}`} file={latest.file} />
      )}
      {latest && <Decision version={latest} />}

      {mode === 'view' && !locked && (canReview || canUpload) && (
        <div className="flex flex-wrap gap-2">
          {canReview && latest && state !== 'approved' && (
            <ApproveButton version={latest} onDone={done} />
          )}
          {canReview && latest && state !== 'returned' && (
            <Button
              size="sm"
              variant="secondary"
              autoFocus={cancelled === 'return'}
              onBlur={() => setCancelled('view')}
              onClick={() => setMode('return')}
            >
              <Undo2 size={15} />
              Вернуть на доработку
            </Button>
          )}
          {canUpload && (
            <Button
              size="sm"
              variant="secondary"
              autoFocus={cancelled === 'upload'}
              onBlur={() => setCancelled('view')}
              onClick={() => setMode('upload')}
            >
              <Upload size={15} />
              {latest ? 'Новая версия' : 'Загрузить материал'}
            </Button>
          )}
        </div>
      )}
      {locked && (
        <p className="text-xs text-ink-muted">
          Публикация вышла — материал больше не меняется.
        </p>
      )}

      {mode === 'upload' && (
        <UploadForm
          bookingId={slot.id}
          resets={state === 'approved'}
          onDone={done}
          onCancel={cancel}
        />
      )}
      {mode === 'return' && latest && (
        <ReturnForm version={latest} onDone={done} onCancel={cancel} />
      )}

      {older.length > 0 && (
        <details className="border-t border-line pt-3">
          <summary className="w-fit cursor-pointer text-[13px] font-semibold text-ink-soft hover:text-ink focus-ring">
            Прошлые версии: {older.length}
          </summary>
          <ul className="mt-3 space-y-3">
            {older.map((m) => (
              <li key={m.id} className="space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-[13px] text-ink-soft">
                  <span className="font-semibold text-ink">
                    Версия {m.version}
                  </span>
                  {/* По версии не успели решить — её место заняла новая. */}
                  {m.status === 'pending' ? (
                    <Badge tone="muted">Заменена</Badge>
                  ) : (
                    <Badge tone={MATERIAL_STATE[m.status].tone}>
                      {MATERIAL_STATE[m.status].label}
                    </Badge>
                  )}
                  <span>{formatMoment(m.createdAt)}</span>
                </div>
                <FileLink file={m.file} />
                <Decision version={m} />
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}

/** Кто и что решил по версии. */
function Decision({ version }: { version: MaterialVersion }) {
  if (version.status === 'pending' || !version.reviewedAt) return null
  return (
    <div className="space-y-1 text-[13px] text-ink-soft">
      {version.reviewComment && (
        <p className="whitespace-pre-line border-l-2 border-danger/50 pl-3 text-sm text-ink [overflow-wrap:anywhere]">
          {version.reviewComment}
        </p>
      )}
      <p className="text-xs text-ink-muted">
        {version.status === 'approved' ? 'Согласовано' : 'Возвращено'}:{' '}
        {version.reviewedBy}, {formatMoment(version.reviewedAt)}
      </p>
    </div>
  )
}

/** Действие формы с тостом: сбой сети — ошибкой, введённое остаётся. */
function useMaterialAction(
  action: (prev: FormState, fd: FormData) => Promise<FormState>,
  onDone: () => void,
) {
  const toast = useToast()
  return useActionState<FormState, FormData>(async (prev, fd) => {
    try {
      const result = await action(prev, fd)
      if (result.ok) {
        toast.success(result.message ?? 'Сохранено')
        onDone()
      }
      return result
    } catch {
      return { error: 'Не удалось сохранить. Попробуйте ещё раз.' }
    }
  }, {})
}

function ApproveButton({
  version,
  onDone,
}: {
  version: MaterialVersion
  onDone: () => void
}) {
  const [state, action, pending] = useMaterialAction(reviewMaterial, onDone)
  // Кнопка на время запроса гаснет и теряет фокус — при отказе ведём к ошибке.
  // Не <form>: окно ставит фокус на первое поле формы, и Enter согласовал бы
  // материал сразу после открытия карточки.
  const boxRef = useRef<HTMLDivElement>(null)
  useFocusFirstError(boxRef, state)
  const approve = () => {
    const fd = new FormData()
    fd.set('materialId', version.id)
    fd.set('seen', version.status)
    fd.set('decision', 'approved')
    startTransition(() => action(fd))
  }
  return (
    <div ref={boxRef} className="contents">
      {state.error && (
        <div className="basis-full">
          <FormError>{state.error}</FormError>
        </div>
      )}
      <Button size="sm" onClick={approve} disabled={pending}>
        <Check size={15} />
        {pending ? 'Согласуем…' : 'Согласовать'}
      </Button>
    </div>
  )
}

function ReturnForm({
  version,
  onDone,
  onCancel,
}: {
  version: MaterialVersion
  onDone: () => void
  onCancel: () => void
}) {
  const formRef = useDraftRef()
  const [state, action, pending] = useMaterialAction(reviewMaterial, onDone)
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
      className="space-y-4 rounded-xl border border-indigo-200 bg-indigo-50/50 p-4"
    >
      <input type="hidden" name="materialId" value={version.id} />
      <input type="hidden" name="seen" value={version.status} />
      <input type="hidden" name="decision" value="returned" />
      <Field
        label="Что доработать"
        required
        hint="Комментарий увидит и рекламодатель."
        error={state.errors?.comment}
      >
        <Textarea name="comment" rows={3} maxLength={1000} autoFocus />
      </Field>
      <FormActions
        error={state.error}
        pending={pending}
        submitLabel="Вернуть"
        onCancel={onCancel}
      />
    </form>
  )
}

function UploadForm({
  bookingId,
  resets,
  onDone,
  onCancel,
}: {
  bookingId: string
  /** Прошлая версия согласована — предупреждаем, что согласуют заново. */
  resets: boolean
  onDone: () => void
  onCancel: () => void
}) {
  const formRef = useDraftRef()
  const [waitUpload, setWaitUpload] = useState(false)
  const [state, action, pending] = useMaterialAction(uploadMaterial, onDone)
  useFocusFirstError(formRef, state)
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    // Файл ещё грузится — его описания в форме пока нет.
    const uploading = !!e.currentTarget.querySelector('[data-uploading]')
    setWaitUpload(uploading)
    if (uploading) return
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
      <input type="hidden" name="bookingId" value={bookingId} />
      <Field
        group
        label="Файл"
        required
        hint={
          resets
            ? 'Новую версию нужно будет согласовать заново.'
            : 'Креатив, ролик или ТЗ.'
        }
        error={state.errors?.file}
      >
        <FileDrop name="file" folder="bookings" autoFocus />
      </Field>
      {waitUpload && (
        <FormError tone="warning">
          Дождитесь окончания загрузки файла.
        </FormError>
      )}
      <FormActions
        error={state.error}
        pending={pending}
        submitLabel="На согласование"
        onCancel={onCancel}
      />
    </form>
  )
}

function FormActions({
  error,
  pending,
  submitLabel,
  onCancel,
}: {
  error?: string
  pending: boolean
  submitLabel: string
  onCancel: () => void
}) {
  return (
    <>
      {error && <FormError>{error}</FormError>}
      <div className="flex justify-end gap-2">
        <Button
          size="sm"
          variant="secondary"
          onClick={onCancel}
          disabled={pending}
        >
          Отмена
        </Button>
        <Button size="sm" type="submit" disabled={pending}>
          {pending ? 'Сохраняем…' : submitLabel}
        </Button>
      </div>
    </>
  )
}
