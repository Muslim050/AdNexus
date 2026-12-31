'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { ExternalLink, FileText, Handshake } from 'lucide-react'
import { acceptOffer, createOffer, voidOffer } from '@/app/actions/offers'
import { CreateDrawer, FormDrawer } from '@/components/forms/CreateDrawer'
import { NewOrder } from '@/components/orders/NewOrder'
import type { OrderFieldsProps } from '@/components/orders/OrderFields'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { useConfirm } from '@/components/ui/Confirm'
import { CopyLink } from '@/components/ui/CopyLink'
import { EmptyState } from '@/components/ui/EmptyState'
import { Field, Textarea } from '@/components/ui/Field'
import { useToast } from '@/components/ui/Toast'
import type { OfferListRow } from '@/lib/data/offers'
import { formatDay, formatMoment } from '@/lib/dates'
import { formatSum } from '@/lib/forms'
import { safeAction } from '@/lib/safeAction'
import { OfferFields, type OfferFieldsProps } from './OfferFields'
import { OFFER_STATE } from './OfferPage'

const ABOUT =
  'Цены и состав запомнятся на сейчас. Даты КП не бронирует: их назначают в заказе.'

/** Кнопка «Новое КП» с формой. */
export function NewOffer(props: OfferFieldsProps) {
  return (
    <CreateDrawer
      label="Новое КП"
      title="Коммерческое предложение"
      description={ABOUT}
      icon={FileText}
      action={createOffer}
      submitLabel="Создать КП"
      panel="xl"
      className="h-[42px]"
    >
      {(state) => <OfferFields state={state} {...props} />}
    </CreateDrawer>
  )
}

type Ordering = Omit<OrderFieldsProps, 'state' | 'offer'>

/** Список КП: версии, согласие клиента и переход к заказу. */
export function OffersView({
  offers,
  limit,
  editing,
}: {
  offers: OfferListRow[]
  /** Больше в списке не бывает. */
  limit: number
  /** Справочники для правки; null — КП только смотрят. */
  editing: { fields: OfferFieldsProps; ordering: Ordering } | null
}) {
  const [form, setForm] = useState<{
    open: boolean
    kind: 'version' | 'accept'
    offer: OfferListRow | null
    round: number
  }>({ open: false, kind: 'accept', offer: null, round: 0 })
  const list = useRef<HTMLUListElement>(null)
  // Кнопка, на которой стоял фокус, после действия исчезает — переводим его на
  // список. Ждём, пока закроется окно: оно само возвращает фокус.
  const focused = useRef<Element | null>(null)
  useEffect(() => {
    const timer = setTimeout(() => {
      const lost = document.activeElement === document.body
      if (lost && focused.current && !focused.current.isConnected) {
        list.current?.focus()
      }
    }, 400)
    return () => clearTimeout(timer)
  }, [offers])
  const show = (kind: 'version' | 'accept', offer: OfferListRow) =>
    setForm((f) => ({ open: true, kind, offer, round: f.round + 1 }))
  const close = () => setForm((f) => ({ ...f, open: false }))

  if (!offers.length) {
    return (
      <EmptyState
        icon={FileText}
        title="КП пока нет"
        description="Составьте предложение из прайса, отправьте клиенту ссылку и после согласия оформите заказ."
      />
    )
  }
  const { offer } = form
  return (
    <>
      <ul
        ref={list}
        tabIndex={-1}
        onFocus={(e) => {
          // Из окон, открытых в строках, событие тоже приходит сюда.
          if (e.currentTarget.contains(e.target)) focused.current = e.target
        }}
        aria-label="Коммерческие предложения"
        className="divide-y divide-line rounded-xl border border-line bg-surface outline-none"
      >
        {offers.map((o) => (
          <Offer
            key={o.id}
            offer={o}
            ordering={editing?.ordering ?? null}
            onVersion={() => show('version', o)}
            onAccept={() => show('accept', o)}
          />
        ))}
      </ul>
      {offers.length === limit && (
        <p className="text-xs text-ink-muted">Показаны последние {limit}.</p>
      )}
      {editing && offer && form.kind === 'version' && (
        <FormDrawer
          open={form.open}
          onClose={close}
          round={form.round}
          title={`КП № ${offer.number}, версия ${offer.version + 1}`}
          description={`${ABOUT} Прежняя версия останется в списке.`}
          icon={FileText}
          action={createOffer}
          submitLabel="Создать версию"
          panel="xl"
        >
          {(state) => (
            <OfferFields state={state} {...editing.fields} base={offer} />
          )}
        </FormDrawer>
      )}
      {editing && offer && form.kind === 'accept' && (
        <FormDrawer
          open={form.open}
          onClose={close}
          round={form.round}
          title={`Клиент принял КП № ${offer.number}`}
          description={`${offer.client}, ${formatSum(offer.total)}`}
          icon={Handshake}
          action={acceptOffer}
          submitLabel="Отметить принятым"
          dialog
        >
          {(state) => (
            <>
              <input type="hidden" name="id" value={offer.id} />
              <Field
                label="Чем подтверждено"
                required
                error={state.errors?.acceptedNote}
                hint="Например: письмо от 12 января, звонок, подпись."
              >
                <Textarea name="acceptedNote" rows={2} maxLength={500} />
              </Field>
            </>
          )}
        </FormDrawer>
      )}
    </>
  )
}

function Offer({
  offer: o,
  ordering,
  onVersion,
  onAccept,
}: {
  offer: OfferListRow
  ordering: Ordering | null
  onVersion: () => void
  onAccept: () => void
}) {
  const toast = useToast()
  const confirm = useConfirm()
  const [pending, setPending] = useState(false)
  const state = OFFER_STATE[o.state]
  const free = !!ordering && o.state !== 'void' && !o.orderId

  const annul = async () => {
    const sure = await confirm({
      title: 'Аннулировать КП?',
      description: `КП № ${o.number}, версия ${o.version}`,
      body: 'Клиент больше не откроет по ссылке ни эту, ни прежние версии. Вернуть нельзя.',
      confirmText: 'Аннулировать',
    })
    if (!sure) return
    setPending(true)
    const failed = 'Не удалось сохранить. Попробуйте ещё раз.'
    const result = await safeAction(voidOffer(o.id), failed)
    setPending(false)
    if (result.ok) toast.success(result.message ?? 'Готово')
    else toast.error(result.error ?? failed)
  }

  return (
    <li className="flex flex-col gap-3 px-4 py-3 xl:flex-row xl:items-center xl:justify-between">
      <div className="min-w-0 space-y-1 text-sm">
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 font-semibold text-ink [overflow-wrap:anywhere]">
          КП № {o.number}
          {o.version > 1 && `, версия ${o.version}`} · {o.client}
          {o.brand && o.brand !== o.client && ` (${o.brand})`}
          <Badge tone={state.tone}>{state.label}</Badge>
        </p>
        <p className="text-xs text-ink-soft [overflow-wrap:anywhere]">
          {formatSum(o.total)} ·{' '}
          {o.rows.map((r) => `${r.name} × ${r.units}`).join(', ')}
        </p>
        <p className="text-xs text-ink-muted [overflow-wrap:anywhere]">
          {[
            o.campaign,
            `действует до ${formatDay(o.validUntil)}`,
            `создал(а) ${o.createdBy}, ${formatMoment(o.createdAt)}`,
            o.acceptedAt &&
              `принято ${formatMoment(o.acceptedAt)}, отметил(а) ${o.acceptedBy}: ${o.acceptedNote}`,
            o.voidedBy && `аннулировал(а) ${o.voidedBy}`,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
        {o.orderId && (
          <Link
            href={`/orders/plans/${o.orderId}`}
            className="inline-block text-xs font-semibold text-indigo-600 underline-offset-2 hover:underline focus-ring"
          >
            Заказ № {o.orderNumber}
            {Number(o.orderTotal) !== o.total &&
              `, сумма другая: ${formatSum(o.orderTotal)}`}
          </Link>
        )}
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        {ordering && o.state === 'accepted' && !o.orderId && (
          <NewOrder {...ordering} offer={o} />
        )}
        {free && o.state === 'open' && (
          <Button size="sm" onClick={onAccept} disabled={pending}>
            Клиент принял
          </Button>
        )}
        {o.linkLive && <CopyLink href={o.href} />}
        <a
          href={o.href}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex h-9 items-center gap-1.5 rounded-md border border-ink/20 bg-surface px-3.5 text-[12.5px] font-bold text-ink hover:border-ink focus-ring"
        >
          <ExternalLink size={15} aria-hidden="true" />
          Открыть
        </a>
        {free && o.last && (
          <Button
            size="sm"
            variant="secondary"
            onClick={onVersion}
            disabled={pending}
          >
            Новая версия
          </Button>
        )}
        {free && (
          <Button size="sm" variant="ghost" onClick={annul} disabled={pending}>
            Аннулировать
          </Button>
        )}
      </div>
    </li>
  )
}
