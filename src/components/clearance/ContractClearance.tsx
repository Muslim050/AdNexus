'use client'

import {
  startTransition,
  useActionState,
  useRef,
  useState,
  type FormEvent,
} from 'react'
import { flushSync } from 'react-dom'
import { ShieldCheck } from 'lucide-react'
import { grantPermit, revokePermit } from '@/app/actions/clearance'
import { newRequestKey } from '@/components/orders/orderForm'
import { Badge, type BadgeTone } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { useConfirm } from '@/components/ui/Confirm'
import { DatePicker } from '@/components/ui/DatePicker'
import { Field, Textarea } from '@/components/ui/Field'
import { FormError } from '@/components/ui/FormError'
import { useToast } from '@/components/ui/Toast'
import { contractBadge } from '@/lib/clearance'
import type { ContractClearance as Info, Permit } from '@/lib/data/clearance'
import { formatDay, formatMoment } from '@/lib/dates'
import { useDraftRef, useFocusFirstError } from '@/lib/draft'
import { formatPercent, formatSum, type FormState } from '@/lib/forms'
import { safeAction } from '@/lib/safeAction'
import { todayTashkent } from '@/lib/week'

/** «Допуск к публикации» договора: состояние, разрешение и его история. */
export function ContractClearance({
  contractId,
  clearance: { late, unpaid, prepayPercent, permits },
  canGrant,
}: {
  contractId: string
  clearance: Info
  canGrant: boolean
}) {
  const [granting, setGranting] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const grantButton = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const active = permits.find((p) => p.active)
  const until = active?.untilDate ?? null
  const badge = contractBadge({ late, until, unpaid })

  const open = () => {
    flushSync(() => setGranting(true))
    panel.current?.querySelector('button')?.focus()
  }
  const cancel = () => {
    flushSync(() => setGranting(false))
    grantButton.current?.focus()
  }
  const done = () => {
    flushSync(() => setGranting(false))
    heading.current?.focus()
  }

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2
          ref={heading}
          tabIndex={-1}
          className="font-display text-lg font-bold text-ink outline-none"
        >
          Допуск к публикации
        </h2>
        {canGrant && late > 0 && !granting && (
          <Button
            ref={grantButton}
            size="sm"
            variant="secondary"
            onClick={open}
          >
            <ShieldCheck size={15} aria-hidden="true" />
            {active ? 'Заменить разрешение' : 'Разрешить до даты'}
          </Button>
        )}
      </div>

      <div className="space-y-2 rounded-xl border border-line bg-surface px-4 py-3 text-sm text-ink">
        <Badge tone={badge.tone} dot>
          {badge.label}
        </Badge>
        <p>
          {late === 0
            ? 'Просрочки по договору нет.'
            : until
              ? `Просрочено ${formatSum(late)}. Выпускать можно публикации с плановой датой до ${formatDay(until)} включительно.`
              : `Просрочено ${formatSum(late)}. Выпускать публикации договора нельзя, пока долг не погашен или выход не разрешил директор.`}
        </p>
        {unpaid > 0 && (
          <p>
            Публикаций впереди без нужной предоплаты: {unpaid}. Выпускать их
            нельзя.
          </p>
        )}
        {Number(prepayPercent) > 0 && (
          <p className="text-ink-soft">
            Предоплата {formatPercent(prepayPercent)}: до выхода столько должно
            быть зачтено за публикацию, а за пакет — целиком. Разрешение
            предоплату не заменяет.
          </p>
        )}
      </div>

      {canGrant && granting && (
        <div ref={panel}>
          <PermitForm
            contractId={contractId}
            replaces={until}
            onCancel={cancel}
            onDone={done}
          />
        </div>
      )}

      {permits.length > 0 && (
        <ul className="divide-y divide-line rounded-xl border border-line bg-surface">
          {permits.map((p) => (
            <PermitRow
              key={p.id}
              permit={p}
              canRevoke={canGrant && p.active}
              onRevoked={() => heading.current?.focus()}
            />
          ))}
        </ul>
      )}
    </section>
  )
}

/**
 * Ключ формы живёт, пока она открыта: повтор после потерянного ответа второе
 * разрешение не создаёт.
 */
function PermitForm({
  contractId,
  replaces,
  onCancel,
  onDone,
}: {
  contractId: string
  /** До какой даты действует нынешнее разрешение. */
  replaces: string | null
  onCancel: () => void
  onDone: () => void
}) {
  const [requestKey] = useState(newRequestKey)
  const toast = useToast()
  const formRef = useDraftRef()
  const [state, action, pending] = useActionState<FormState, FormData>(
    async (prev, fd) => {
      const failed = navigator.onLine
        ? 'Сервер не ответил. Отправьте ещё раз: если разрешение уже выдано, второго не будет.'
        : 'Нет сети, разрешение не выдано. Повторите, когда связь появится.'
      const result = await safeAction(grantPermit(prev, fd), failed)
      if (result.ok) {
        toast.success(result.message ?? 'Выход разрешён')
        onDone()
      }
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
      className="space-y-4 rounded-xl border border-indigo-200 bg-indigo-50/50 p-4"
    >
      <input type="hidden" name="contractId" value={contractId} />
      <input type="hidden" name="requestKey" value={requestKey} />
      <p className="text-xs text-ink-muted">
        Долг останется: разрешение только позволяет выпускать публикации.
        {replaces &&
          ` Прежнее, до ${formatDay(replaces)}, перестанет действовать.`}
      </p>
      <Field
        label="Разрешить до"
        required
        hint="Последний плановый день публикации, включительно."
        error={state.errors?.until}
      >
        <DatePicker name="until" min={todayTashkent()} />
      </Field>
      <Field label="Причина" required error={state.errors?.reason}>
        <Textarea
          name="reason"
          rows={2}
          maxLength={500}
          placeholder="Например: клиент платит в пятницу"
        />
      </Field>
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
          {pending ? 'Разрешаем…' : 'Разрешить'}
        </Button>
      </div>
    </form>
  )
}

const permitState = (p: Permit): { label: string; tone: BadgeTone } =>
  p.revokedAt
    ? p.replaced
      ? { label: 'Заменено', tone: 'muted' }
      : { label: 'Отозвано', tone: 'danger' }
    : p.active
      ? { label: 'Действует', tone: 'success' }
      : { label: 'Кончилось', tone: 'muted' }

function PermitRow({
  permit: p,
  canRevoke,
  onRevoked,
}: {
  permit: Permit
  canRevoke: boolean
  onRevoked: () => void
}) {
  const toast = useToast()
  const confirm = useConfirm()
  const [pending, setPending] = useState(false)
  const { label, tone } = permitState(p)

  const revoke = async () => {
    const sure = await confirm({
      title: 'Отозвать разрешение?',
      description: `До ${formatDay(p.untilDate)}`,
      body: 'Пока по договору есть просрочка, выпускать публикации будет нельзя. Уже вышедших это не касается.',
      confirmText: 'Отозвать',
    })
    if (!sure) return
    setPending(true)
    const failed = 'Не удалось отозвать разрешение. Попробуйте ещё раз.'
    const result = await safeAction(revokePermit(p.id), failed)
    setPending(false)
    if (result.ok) {
      toast.success(result.message ?? 'Разрешение отозвано')
      onRevoked()
    } else toast.error(result.error ?? failed)
  }

  return (
    <li className="flex flex-col gap-3 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 font-semibold text-ink">
          До {formatDay(p.untilDate)}
          <Badge tone={tone}>{label}</Badge>
        </p>
        <p className="mt-1 whitespace-pre-line text-ink [overflow-wrap:anywhere]">
          {p.reason}
        </p>
        <p className="mt-1 text-xs text-ink-muted [overflow-wrap:anywhere]">
          {[
            `разрешил(а) ${p.createdBy}, ${formatMoment(p.createdAt)}`,
            p.revokedAt &&
              `${p.replaced ? 'заменил(а)' : 'отозвал(а)'} ${p.revokedBy}, ${formatMoment(p.revokedAt)}`,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      </div>
      {canRevoke && (
        <Button
          size="sm"
          variant="danger"
          className="shrink-0 self-start sm:self-auto"
          onClick={revoke}
          disabled={pending}
        >
          {pending ? 'Отзываем…' : 'Отозвать'}
        </Button>
      )}
    </li>
  )
}
