'use client'

import {
  startTransition,
  useActionState,
  useRef,
  useState,
  type FormEvent,
} from 'react'
import { Check, Undo2 } from 'lucide-react'
import { reviewStat } from '@/app/actions/facts'
import type { CalendarSlot } from '@/components/calendar/types'
import { useSessionUser } from '@/components/session/SessionProvider'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Field, Textarea } from '@/components/ui/Field'
import { FormError } from '@/components/ui/FormError'
import { useToast } from '@/components/ui/Toast'
import { formatDay, formatMoment } from '@/lib/dates'
import { useDraftRef, useFocusFirstError } from '@/lib/draft'
import type { FormState } from '@/lib/forms'
import { can, isStaffRole } from '@/lib/roles'
import { safeAction } from '@/lib/safeAction'
import {
  STAT_STATE,
  statState,
  type StatStatus,
  type StatVersion,
} from '@/lib/stats'

/**
 * Проверка показов: статус последней версии, решение и прошлые версии. Свои
 * показы не проверяют. Клиенту проверка не видна, и блока у него нет.
 */
export function StatBlock({ slot }: { slot: CalendarSlot }) {
  const user = useSessionUser()
  const statusRef = useRef<HTMLDivElement>(null)
  const [returning, setReturning] = useState(false)
  // «Отмена» возвращает фокус на кнопку, которая открыла форму.
  const [cancelled, setCancelled] = useState(false)
  // Строка могла уйти из-под фильтра и больше не обновится — решение помним.
  const [decided, setDecided] = useState<Decided | null>(null)

  const [last, ...older] = slot.stats
  const latest =
    last && decided?.id === last.id && decided.seen === last.status
      ? { ...last, ...decided.now, reviewedAt: null }
      : last
  const state = statState(slot.fact, latest ?? null)
  // Показы очистили: проверять нечего, остаётся только история.
  const past = state && state !== 'none' ? older : slot.stats
  if (!user || !isStaffRole(user.role)) return null
  if (!state && !past.length) return null

  const mayReview = can(user, 'stats.review')
  const open = state !== null && state !== 'none' ? latest : null
  const done = (now: Decided) => {
    // Второе решение подряд сравниваем с той же строкой, что и первое: сама она
    // не обновилась.
    setDecided(last ? { ...now, seen: last.status } : now)
    setReturning(false)
    setCancelled(false)
    // Кнопка исчезает — фокус переводим на строку состояния.
    statusRef.current?.focus()
  }

  return (
    <div className="space-y-3 border-t border-line pt-4">
      {state && (
        <div
          ref={statusRef}
          tabIndex={-1}
          className="flex flex-wrap items-center gap-x-3 gap-y-1.5 focus-ring"
        >
          <span className="text-[13px] font-semibold text-ink">Показы</span>
          <Badge tone={STAT_STATE[state].tone} dot>
            {STAT_STATE[state].label}
          </Badge>
        </div>
      )}
      {state === 'none' && (
        <p className="text-[13px] text-ink-soft">
          Клиент их не увидит. Откройте «Изменить факт» и сохраните ещё раз.
        </p>
      )}
      {open && <Details version={open} />}
      {open && mayReview && open.mine && open.status === 'pending' && (
        <p className="text-[13px] text-ink-soft">
          Эти показы внесли вы: проверить должен другой сотрудник.
        </p>
      )}
      {open && mayReview && !open.mine && !returning && (
        <div className="flex flex-wrap gap-2">
          {open.status !== 'approved' && (
            <ApproveButton key={open.id} version={open} onDone={done} />
          )}
          {open.status !== 'returned' && (
            <Button
              size="sm"
              variant="secondary"
              autoFocus={cancelled}
              onBlur={() => setCancelled(false)}
              onClick={() => setReturning(true)}
            >
              <Undo2 size={15} />
              Вернуть
            </Button>
          )}
        </div>
      )}
      {open && mayReview && !open.mine && returning && (
        <ReturnForm
          key={open.id}
          version={open}
          onDone={done}
          onCancel={() => {
            setCancelled(true)
            setReturning(false)
          }}
        />
      )}

      {past.length > 0 && (
        <details>
          <summary className="w-fit cursor-pointer text-[13px] font-semibold text-ink-soft hover:text-ink focus-ring">
            Прошлые версии показов: {past.length}
          </summary>
          <ul className="mt-3 space-y-3">
            {past.map((v) => (
              <li key={v.id} className="space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-[13px]">
                  <span className="font-semibold text-ink tnum">
                    {v.value.toLocaleString('ru-RU')}
                  </span>
                  {/* Проверить не успели — её место заняла новая. */}
                  {v.status === 'pending' ? (
                    <Badge tone="muted">Не проверяли</Badge>
                  ) : (
                    <Badge tone={STAT_STATE[v.status].tone}>
                      {STAT_STATE[v.status].label}
                    </Badge>
                  )}
                </div>
                <Details version={v} />
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}

/** Откуда число и что по нему решили. */
function Details({ version: v }: { version: StatVersion }) {
  return (
    <div className="space-y-1 text-xs text-ink-muted [overflow-wrap:anywhere]">
      {v.status === 'returned' && (
        <p className="whitespace-pre-line border-l-2 border-danger/50 pl-3 text-sm text-ink">
          {v.reviewComment}
        </p>
      )}
      <p>
        {[
          v.measuredOn && `Замер ${formatDay(v.measuredOn)}`,
          v.source && `источник: ${v.source}`,
        ]
          .filter(Boolean)
          .join(', ') || 'Дата замера и источник не указаны'}
      </p>
      <p>
        Внёс: {v.createdBy}, {formatMoment(v.createdAt)}
      </p>
      {v.status !== 'pending' && v.reviewedAt && (
        <p>
          {v.status === 'approved' ? 'Проверил' : 'Вернул'}: {v.reviewedBy},{' '}
          {formatMoment(v.reviewedAt)}
        </p>
      )}
    </div>
  )
}

interface Decided {
  id: string
  /** Каким статус был до решения. */
  seen: StatStatus
  now: { status: StatStatus; reviewComment: string }
}

/** Решение с тостом: сбой сети — ошибкой, введённое остаётся. */
function useReview(version: StatVersion, onDone: (now: Decided) => void) {
  const toast = useToast()
  return useActionState<FormState, FormData>(async (prev, fd) => {
    fd.set('statId', version.id)
    fd.set('seen', version.status)
    const result = await safeAction(
      reviewStat(prev, fd),
      'Не удалось сохранить решение. Попробуйте ещё раз.',
    )
    if (result.ok) {
      toast.success(result.message ?? 'Сохранено')
      onDone({
        id: version.id,
        seen: version.status,
        now: {
          status: fd.get('decision') === 'approved' ? 'approved' : 'returned',
          reviewComment: String(fd.get('comment') ?? ''),
        },
      })
    }
    return result
  }, {})
}

function ApproveButton({
  version,
  onDone,
}: {
  version: StatVersion
  onDone: (now: Decided) => void
}) {
  const [state, action, pending] = useReview(version, onDone)
  // Не <form>: окно ставит фокус на первое поле формы, и Enter подтвердил бы
  // показы сразу после открытия карточки.
  const boxRef = useRef<HTMLDivElement>(null)
  useFocusFirstError(boxRef, state)
  const approve = () => {
    const fd = new FormData()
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
        {pending ? 'Подтверждаем…' : 'Подтвердить показы'}
      </Button>
    </div>
  )
}

function ReturnForm({
  version,
  onDone,
  onCancel,
}: {
  version: StatVersion
  onDone: (now: Decided) => void
  onCancel: () => void
}) {
  const formRef = useDraftRef()
  const [state, action, pending] = useReview(version, onDone)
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
      <input type="hidden" name="decision" value="returned" />
      <Field
        label="Что исправить"
        required
        hint="Клиент комментарий не увидит."
        error={state.errors?.comment}
      >
        <Textarea name="comment" rows={3} maxLength={1000} autoFocus />
      </Field>
      {state.error && <FormError>{state.error}</FormError>}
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
          {pending ? 'Сохраняем…' : 'Вернуть'}
        </Button>
      </div>
    </form>
  )
}
