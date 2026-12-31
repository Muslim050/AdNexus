'use client'

import {
  startTransition,
  useActionState,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react'
import { Check, PenLine, Undo2, Upload } from 'lucide-react'
import {
  reviewMaterial,
  saveMaterialText,
  uploadMaterial,
} from '@/app/actions/materials'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Field, Textarea } from '@/components/ui/Field'
import { FileCard, FileDrop, FileLink } from '@/components/ui/FileDrop'
import { FormError } from '@/components/ui/FormError'
import { useToast } from '@/components/ui/Toast'
import { formatMoment } from '@/lib/dates'
import {
  draftWithin,
  hasDraft,
  markSaved,
  useDraftRef,
  useFocusFirstError,
} from '@/lib/draft'
import type { FormState } from '@/lib/forms'
import {
  MATERIAL_STATE,
  MAX_MATERIAL_TEXT,
  latestMaterial,
  materialLocked,
  materialState,
  type MaterialVersion,
} from '@/lib/materials'
import { safeAction } from '@/lib/safeAction'
import type { CalendarSlot } from './types'

type Mode = 'view' | 'upload' | 'text' | 'return'

/**
 * Материал брони: последняя версия, согласование и прошлые версии. Новая
 * загрузка снова ждёт согласования; после выхода материал не меняют.
 */
export function MaterialBlock({
  slot,
  canReview,
  canUpload,
  inline = false,
}: {
  slot: CalendarSlot
  canReview: boolean
  canUpload: boolean
  /** Поле текста всегда открыто — в «Размещениях», как в прототипе. */
  inline?: boolean
}) {
  const [mode, setMode] = useState<Mode>('view')
  // После действия кнопка исчезает — фокус переводим на строку состояния.
  const statusRef = useRef<HTMLDivElement>(null)
  const latest = latestMaterial(slot.materials)
  const state = materialState(slot.materials)
  const older = slot.materials.filter((m) => m.id !== latest?.id)
  const locked = materialLocked(slot.fact)
  // Возвращают то, что видят: пока пишут комментарий, текст не правят.
  const writing = inline && canUpload && !locked && mode !== 'return'

  // «Отмена» возвращает фокус на кнопку, которая открыла форму.
  const [cancelled, setCancelled] = useState<Mode>('view')
  const cancel = () => {
    setCancelled(mode)
    setMode('view')
  }

  // Решают по сохранённой версии, а в открытом поле уже другой текст.
  const blockRef = useRef<HTMLDivElement>(null)
  const [held, setHeld] = useState(false)
  const whenSaved = (act: () => void) => {
    const unsaved = draftWithin(blockRef.current)
    setHeld(unsaved)
    if (!unsaved) act()
  }

  const done = () => {
    setHeld(false)
    setCancelled('view')
    setMode('view')
    statusRef.current?.focus()
  }

  return (
    <div ref={blockRef} onInput={() => setHeld(false)} className="space-y-3">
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

      {latest?.file && (
        <FileCard label={`Версия ${latest.version}`} file={latest.file} />
      )}
      {latest?.text && !writing && <MaterialText text={latest.text} />}
      {writing && latest?.text && <MaterialLinks text={latest.text} />}
      {latest && <Decision version={latest} />}
      {writing && (
        <TextForm
          bookingId={slot.id}
          text={latest?.text ?? ''}
          resets={state === 'approved'}
          onDone={done}
        />
      )}

      {mode === 'view' && !locked && (canReview || canUpload) && (
        <div className="flex flex-wrap gap-2">
          {held && (
            <div className="basis-full">
              <FormError tone="warning">
                Текст в поле ещё не сохранён. Сохраните его, а потом решайте.
              </FormError>
            </div>
          )}
          {canReview && latest && state !== 'approved' && (
            <ApproveButton version={latest} onDone={done} guard={whenSaved} />
          )}
          {canReview && latest && state !== 'returned' && (
            <Button
              size="sm"
              variant="secondary"
              autoFocus={cancelled === 'return'}
              onBlur={() => setCancelled('view')}
              onClick={() => whenSaved(() => setMode('return'))}
            >
              <Undo2 size={15} />
              Вернуть на доработку
            </Button>
          )}
          {canUpload && !inline && (
            <Button
              size="sm"
              variant="secondary"
              autoFocus={cancelled === 'text'}
              onBlur={() => setCancelled('view')}
              onClick={() => setMode('text')}
            >
              <PenLine size={15} />
              {latest?.text ? 'Изменить текст' : 'Текст или ссылка'}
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
              {latest?.file ? 'Новый файл' : 'Загрузить файл'}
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
      {mode === 'text' && (
        <TextForm
          bookingId={slot.id}
          text={latest?.text ?? ''}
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
                {m.file && <FileLink file={m.file} />}
                {m.text && <MaterialText text={m.text} />}
                <Decision version={m} />
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}

const LINK = /(https?:\/\/[^\s<>"]+)/i

/** Ссылки сохранённого текста: в открытом поле по ним не перейти. */
function MaterialLinks({ text }: { text: string }) {
  const links = [...new Set(text.split(LINK).filter((_, i) => i % 2))]
  if (!links.length) return null
  return (
    <ul className="space-y-1 text-sm">
      {links.map((href) => (
        <li key={href} className="[overflow-wrap:anywhere]">
          <TextLink href={href} />
        </li>
      ))}
    </ul>
  )
}

const TextLink = ({ href }: { href: string }) => (
  <a
    href={href}
    target="_blank"
    rel="noopener noreferrer"
    className="font-semibold text-indigo-600 underline-offset-2 hover:underline focus-ring"
  >
    {href}
  </a>
)

/** Текст материала; адреса в нём открываются. */
function MaterialText({ text }: { text: string }) {
  return (
    <p className="whitespace-pre-line rounded-lg border border-line bg-paper/60 px-3 py-2.5 text-sm leading-relaxed text-ink [overflow-wrap:anywhere]">
      {text.split(LINK).map((part, i) =>
        // Нечётные части — то, что совпало с адресом.
        i % 2 ? <TextLink key={i} href={part} /> : part,
      )}
    </p>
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
    const result = await safeAction(
      action(prev, fd),
      'Не удалось сохранить. Попробуйте ещё раз.',
    )
    if (result.ok) {
      toast.success(result.message ?? 'Сохранено')
      onDone()
    }
    return result
  }, {})
}

function ApproveButton({
  version,
  onDone,
  guard,
}: {
  version: MaterialVersion
  onDone: () => void
  /** Не даёт решать, пока в поле несохранённый текст. */
  guard: (act: () => void) => void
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
      <Button size="sm" onClick={() => guard(approve)} disabled={pending}>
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

/** Материал текстом. Без `onCancel` форма открыта всегда и остаётся на месте. */
function TextForm({
  bookingId,
  text,
  resets,
  onDone,
  onCancel,
}: {
  bookingId: string
  text: string
  resets: boolean
  onDone: () => void
  onCancel?: () => void
}) {
  const formRef = useDraftRef()
  const [state, action, pending] = useMaterialAction(saveMaterialText, () => {
    markSaved(formRef.current)
    onDone()
  })
  useFocusFirstError(formRef, state)
  // Версию сменили без этого поля (файл, другой сотрудник): нетронутое поле
  // показывает новый текст, и это не черновик. Введённое не трогаем.
  useEffect(() => {
    const form = formRef.current
    const area = form?.querySelector('textarea')
    if (!form || !area) return
    if (area.value !== text && hasDraft(form)) return
    area.value = text
    markSaved(form)
  }, [text, formRef])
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
      className={
        onCancel
          ? 'space-y-4 rounded-xl border border-indigo-200 bg-indigo-50/50 p-4'
          : 'space-y-3'
      }
    >
      <input type="hidden" name="bookingId" value={bookingId} />
      <Field
        label="Текст или ссылка"
        required={!!onCancel}
        hint={
          resets
            ? 'Замена материала сбросит согласование.'
            : `До ${MAX_MATERIAL_TEXT.toLocaleString('ru-RU')} знаков. Длиннее — файлом.`
        }
        error={state.errors?.text}
      >
        <Textarea
          name="text"
          rows={onCancel ? 5 : 3}
          // На время отправки не правим: форма запомнит отправленное.
          readOnly={pending}
          autoFocus={!!onCancel}
          defaultValue={text}
          aria-invalid={!!state.errors?.text || undefined}
        />
      </Field>
      {onCancel ? (
        <FormActions
          error={state.error}
          pending={pending}
          submitLabel="На согласование"
          onCancel={onCancel}
        />
      ) : (
        <>
          {state.error && <FormError>{state.error}</FormError>}
          <Button
            size="sm"
            type="submit"
            variant="secondary"
            disabled={pending}
          >
            {pending ? 'Сохраняем…' : 'Сохранить материал'}
          </Button>
        </>
      )}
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
