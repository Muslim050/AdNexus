'use client'

import {
  startTransition,
  useActionState,
  useRef,
  useState,
  useTransition,
  type FormEvent,
} from 'react'
import { flushSync } from 'react-dom'
import { Plus, Trash2 } from 'lucide-react'
import { deleteBannerFact, saveBannerFact } from '@/app/actions/bannerFacts'
import { newRequestKey } from '@/components/orders/orderForm'
import { Button } from '@/components/ui/Button'
import { DatePicker } from '@/components/ui/DatePicker'
import { FormError } from '@/components/ui/FormError'
import { Field, Input } from '@/components/ui/Field'
import { MoneyInput } from '@/components/ui/MoneyInput'
import { useToast } from '@/components/ui/Toast'
import {
  bannerResult,
  needsLook,
  resultText,
  showsText,
  type BannerMeasure,
} from '@/lib/banners'
import { cn } from '@/lib/cn'
import type { BannerFactRow } from '@/lib/data/banners'
import { formatDay, formatMoment } from '@/lib/dates'
import { useDraftRef, useFocusFirstError } from '@/lib/draft'
import type { FormState } from '@/lib/forms'
import { safeAction } from '@/lib/safeAction'

interface Shown {
  units: number
  startDate: string
  endDate: string
  /** Новые версии сверху. */
  facts: BannerFactRow[]
}

/** Итог показа строкой — одна и та же в календаре и в карточке заказа. */
export function FactLine({
  banner,
  today,
  className,
}: {
  banner: Shown
  today: string
  className?: string
}) {
  const [fact] = banner.facts
  const result = bannerResult(banner, fact ?? null, today)
  return (
    <span
      className={cn(
        'tnum',
        needsLook(result) ? 'text-warning' : 'text-ink-soft',
        className,
      )}
    >
      {resultText(result, fact?.measuredOn)}
    </span>
  )
}

/** Факт одного баннера: итог, версии и форма. */
export function BannerFact({
  banner,
  today,
  canEdit,
}: {
  banner: Shown & { id: string; measure: BannerMeasure }
  today: string
  canEdit: boolean
}) {
  const [fact, ...older] = banner.facts
  const result = bannerResult(banner, fact ?? null, today)
  const started = banner.startDate <= today
  const [editing, setEditing] = useState(false)
  // Что собираются удалить: внесли новое число — подтверждают заново.
  const [confirmingId, setConfirmingId] = useState<string | null>(null)
  const confirming = !!fact && confirmingId === fact.id
  const [removing, startRemove] = useTransition()
  const toast = useToast()
  const line = useRef<HTMLParagraphElement>(null)
  const keep = useRef<HTMLButtonElement>(null)

  /** Кнопка с фокусом исчезает — возвращаем его на итог. */
  const settle = (change: () => void) => {
    flushSync(change)
    line.current?.focus()
  }
  const remove = () => {
    if (!fact) return
    startRemove(async () => {
      const result = await safeAction(
        deleteBannerFact(banner.id, fact.id),
        'Не удалось удалить факт. Проверьте связь и попробуйте ещё раз.',
      )
      if (result.ok) toast.success(result.message ?? 'Факт удалён')
      else toast.error(result.error ?? 'Не удалось удалить факт')
      setConfirmingId(null)
      line.current?.focus()
    })
  }

  return (
    <div className="space-y-3">
      <p ref={line} tabIndex={-1} className="text-sm outline-none">
        <FactLine banner={banner} today={today} className="font-semibold" />
      </p>
      {result.state === 'running' && (
        <p className="text-xs text-ink-muted tnum">
          При ровном показе к этому дню было бы{' '}
          {showsText(result.expected, banner.measure)}.
        </p>
      )}
      {fact && <Source fact={fact} />}
      {older.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer py-1 font-semibold text-ink-soft hover:text-ink focus-ring">
            Прежние числа · {older.length}
          </summary>
          <ul className="mt-2 divide-y divide-line border-y border-line">
            {older.map((f) => (
              <li key={f.id} className="space-y-1 py-2">
                <p className="text-ink tnum">
                  {showsText(f.impressions, banner.measure)} на{' '}
                  {formatDay(f.measuredOn)}
                </p>
                <Source fact={f} />
              </li>
            ))}
          </ul>
        </details>
      )}
      {!started && !fact && (
        <p className="text-xs text-ink-muted">
          Показ начнётся {formatDay(banner.startDate)}: факт вносят с этого дня.
        </p>
      )}

      {canEdit && editing && (
        <FactForm
          banner={banner}
          today={today}
          onDone={() => settle(() => setEditing(false))}
        />
      )}
      {canEdit && !editing && (
        <div className="flex flex-wrap items-center gap-2">
          {confirming ? (
            <>
              <p id={`${banner.id}-ask`} className="w-full text-sm text-ink">
                Удалить все внесённые числа? Вернуть их нельзя.
              </p>
              <Button
                size="sm"
                variant="danger"
                onClick={remove}
                disabled={removing}
              >
                {removing ? 'Удаляем…' : 'Да, удалить'}
              </Button>
              <Button
                ref={keep}
                size="sm"
                variant="secondary"
                aria-describedby={`${banner.id}-ask`}
                onClick={() => settle(() => setConfirmingId(null))}
                disabled={removing}
              >
                Оставить
              </Button>
            </>
          ) : (
            <>
              {started && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setEditing(true)}
                >
                  <Plus size={14} />
                  {fact ? 'Внести новое число' : 'Внести факт'}
                </Button>
              )}
              {fact && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    flushSync(() => setConfirmingId(fact.id))
                    // Повторный Enter не должен удалять.
                    keep.current?.focus()
                  }}
                >
                  <Trash2 size={14} />
                  Удалить факт
                </Button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}

function Source({ fact }: { fact: BannerFactRow }) {
  return (
    <p className="text-xs text-ink-muted [overflow-wrap:anywhere]">
      {fact.source}. Внёс: {fact.createdBy}, {formatMoment(fact.createdAt)}
    </p>
  )
}

/**
 * Новое число. Ключ формы живёт, пока она открыта: повтор после потерянного
 * ответа второй версии не создаёт.
 */
function FactForm({
  banner,
  today,
  onDone,
}: {
  banner: Shown & { id: string; measure: BannerMeasure }
  today: string
  onDone: () => void
}) {
  const [requestKey] = useState(newRequestKey)
  const toast = useToast()
  const formRef = useDraftRef()
  const [state, action, pending] = useActionState<FormState, FormData>(
    async (prev, fd) => {
      const result = await safeAction(
        saveBannerFact(prev, fd),
        navigator.onLine
          ? 'Сервер не ответил. Отправьте ещё раз: если число уже записано, второго не будет.'
          : 'Нет сети, факт не внесён. Повторите, когда связь появится.',
      )
      if (result.ok) {
        toast.success(result.message ?? 'Факт внесён')
        onDone()
      }
      return result
    },
    {},
  )
  useFocusFirstError(formRef, state)
  const errors = state.errors
  const [last] = banner.facts
  const [measuredOn, setMeasuredOn] = useState(today)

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
      <input type="hidden" name="serviceId" value={banner.id} />
      <input type="hidden" name="requestKey" value={requestKey} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label={
            banner.measure === 'vcpm'
              ? 'Видимых показов всего'
              : 'Показов всего'
          }
          required
          hint={
            `С начала периода, ${formatDay(banner.startDate)}, а не за день.` +
            (last
              ? ` Сейчас: ${last.impressions.toLocaleString('ru-RU')}.`
              : '')
          }
          error={errors?.impressions}
        >
          <MoneyInput
            name="impressions"
            decimals={0}
            placeholder=""
            autoFocus
          />
        </Field>
        <Field
          label="На какую дату"
          required
          error={errors?.measuredOn}
          warning={
            last &&
            measuredOn < last.measuredOn &&
            `Уже есть число на ${formatDay(last.measuredOn)}. Действовать будет это, более раннее`
          }
        >
          <DatePicker
            name="measuredOn"
            value={measuredOn}
            onChange={setMeasuredOn}
            min={banner.startDate}
            max={today}
          />
        </Field>
      </div>
      <Field
        label="Источник"
        required
        hint="Откуда число: рекламный сервер, отчёт, счётчик сайта."
        error={errors?.source}
      >
        <Input name="source" maxLength={200} />
      </Field>
      {state.error && <FormError>{state.error}</FormError>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          variant="secondary"
          size="sm"
          onClick={onDone}
          disabled={pending}
        >
          Отмена
        </Button>
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? 'Сохраняем…' : 'Сохранить'}
        </Button>
      </div>
    </form>
  )
}
