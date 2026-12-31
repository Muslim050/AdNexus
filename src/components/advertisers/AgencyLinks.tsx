'use client'

import {
  startTransition,
  useActionState,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react'
import { flushSync } from 'react-dom'
import { Plus } from 'lucide-react'
import { closeLink, linkBrand } from '@/app/actions/agencies'
import { Badge, type BadgeTone } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { DatePicker } from '@/components/ui/DatePicker'
import { Block } from '@/components/ui/DetailBlock'
import { Field } from '@/components/ui/Field'
import { FormError } from '@/components/ui/FormError'
import { SelectField } from '@/components/ui/SelectField'
import { useToast } from '@/components/ui/Toast'
import { linkState } from '@/lib/agencies'
import type { AdvertiserRow, ClientLink } from '@/lib/data/advertisers'
import { formatDay, formatPeriod } from '@/lib/dates'
import { useDraftRef, useFocusFirstError } from '@/lib/draft'
import type { FormState } from '@/lib/forms'
import { safeAction } from '@/lib/safeAction'

export interface BrandOption {
  id: string
  name: string
  legalName: string
}

const STATE: Record<
  ReturnType<typeof linkState>,
  { label: string; tone: BadgeTone }
> = {
  active: { label: 'Действует', tone: 'success' },
  future: { label: 'Ещё не началась', tone: 'info' },
  past: { label: 'Закрыта', tone: 'muted' },
}

const period = (l: ClientLink) =>
  l.endDate
    ? formatPeriod(l.startDate, l.endDate)
    : `с ${formatDay(l.startDate)}`

/**
 * Связи клиента: у агентства — бренды, их здесь добавляют и закрывают, у
 * бренда — его агентства, только посмотреть.
 */
export function AgencyLinks({
  client,
  brands,
  today,
  canEdit,
}: {
  client: AdvertiserRow
  brands: BrandOption[]
  today: string
  canEdit: boolean
}) {
  const isAgency = client.kind === 'agency'
  const manage = isAgency && canEdit
  /** 'new' — добавляем бренд, иначе id связи, которую закрываем. */
  const [form, setForm] = useState<string | null>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLUListElement>(null)

  // Форма исчезает вместе с фокусом — возвращаем его на «Добавить бренд».
  const close = () => {
    flushSync(() => setForm(null))
    addButton.current?.focus()
  }
  const cancelClosing = (id: string) => {
    flushSync(() => setForm(null))
    list.current
      ?.querySelector<HTMLElement>(`[data-link="${id}"] button`)
      ?.focus()
  }

  return (
    <Block title={isAgency ? 'Бренды агентства' : 'Агентства'} plain>
      {client.links.length === 0 ? (
        <p className="text-sm text-ink-muted">
          {isAgency
            ? 'Брендов пока нет: по договору агентства некого разместить'
            : 'Агентства этот бренд не ведут'}
        </p>
      ) : (
        <ul ref={list} className="divide-y divide-line">
          {client.links.map((l) => {
            const state = STATE[linkState(l, today)]
            return (
              <li
                key={l.id}
                data-link={l.id}
                className="space-y-3 py-2.5 first:pt-0 last:pb-0"
              >
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-ink [overflow-wrap:anywhere]">
                      {l.name}
                    </p>
                    <p className="text-xs text-ink-muted tnum">{period(l)}</p>
                  </div>
                  <span className="flex flex-wrap items-center gap-3">
                    <Badge tone={state.tone} dot>
                      {state.label}
                    </Badge>
                    {manage && !l.endDate && form !== l.id && (
                      <button
                        type="button"
                        onClick={() => setForm(l.id)}
                        aria-label={`Закрыть связь: ${l.name}`}
                        className="py-1 text-xs font-semibold text-indigo-600 underline-offset-2 hover:underline focus-ring"
                      >
                        Закрыть
                      </button>
                    )}
                  </span>
                </div>
                {manage && form === l.id && (
                  <LinkForm
                    action={closeLink}
                    submitLabel="Закрыть связь"
                    onDone={close}
                    onCancel={() => cancelClosing(l.id)}
                  >
                    {(errors) => (
                      <>
                        <input type="hidden" name="id" value={l.id} />
                        <Field
                          label="Последний день"
                          required
                          hint="Этот день ещё входит. Прежние заказы останутся как были."
                          error={errors?.endDate}
                        >
                          <DatePicker
                            name="endDate"
                            defaultValue={
                              l.startDate > today ? l.startDate : today
                            }
                            invalid={!!errors?.endDate}
                          />
                        </Field>
                      </>
                    )}
                  </LinkForm>
                )}
              </li>
            )
          })}
        </ul>
      )}

      {manage &&
        (form === 'new' ? (
          <LinkForm
            action={linkBrand}
            submitLabel="Добавить"
            onDone={close}
            onCancel={close}
          >
            {(errors) => (
              <>
                <input type="hidden" name="agencyId" value={client.id} />
                <Field label="Бренд" required error={errors?.brandId}>
                  <SelectField
                    name="brandId"
                    placeholder="Выберите бренд"
                    emptyText="Сначала добавьте рекламодателя"
                    invalid={!!errors?.brandId}
                    options={brands.map((b) => ({
                      value: b.id,
                      label: b.name,
                      hint: b.legalName || undefined,
                    }))}
                  />
                </Field>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field
                    label="С какого дня"
                    required
                    error={errors?.startDate}
                  >
                    <DatePicker
                      name="startDate"
                      defaultValue={today}
                      invalid={!!errors?.startDate}
                    />
                  </Field>
                  <Field
                    label="Последний день"
                    hint="Пусто — без срока."
                    error={errors?.endDate}
                  >
                    <DatePicker
                      name="endDate"
                      clearable
                      invalid={!!errors?.endDate}
                    />
                  </Field>
                </div>
              </>
            )}
          </LinkForm>
        ) : (
          <Button
            ref={addButton}
            size="sm"
            variant="secondary"
            onClick={() => setForm('new')}
          >
            <Plus size={15} />
            Добавить бренд
          </Button>
        ))}
    </Block>
  )
}

/** Короткая форма внутри карточки: ошибка оставляет введённое на месте. */
function LinkForm({
  action: send,
  submitLabel,
  onDone,
  onCancel,
  children,
}: {
  action: (prev: FormState, fd: FormData) => Promise<FormState>
  submitLabel: string
  onDone: () => void
  onCancel: () => void
  children: (errors: FormState['errors']) => ReactNode
}) {
  const toast = useToast()
  const formRef = useDraftRef()
  const [state, action, pending] = useActionState<FormState, FormData>(
    async (prev, fd) => {
      const result = await safeAction(
        send(prev, fd),
        'Не удалось сохранить. Проверьте связь и попробуйте ещё раз.',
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
    formRef.current?.querySelector<HTMLElement>('button')?.focus()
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
      {children(state.errors)}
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
          {pending ? 'Сохраняем…' : submitLabel}
        </Button>
      </div>
    </form>
  )
}
