'use client'

import { useEffect, useRef, useState, useTransition } from 'react'
import { flushSync } from 'react-dom'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  ArrowLeft,
  CalendarDays,
  Check,
  Coins,
  Pencil,
  Send,
  Trash2,
  Wallet,
} from 'lucide-react'
import { updateBooking } from '@/app/actions/bookings'
import {
  cancelOrder,
  removeOrderItem,
  setServiceDone,
} from '@/app/actions/orders'
import { addOrderPayment, creditOrder } from '@/app/actions/payments'
import { PageHeader } from '@/components/PageHeader'
import { FactLine } from '@/components/banners/BannerFact'
import { CostsBlock } from '@/components/costs/CostsBlock'
import {
  BookingFields,
  type AdvertiserChoice,
  type ContractChoice,
  type FormatChoice,
  type ManagerChoice,
} from '@/components/calendar/BookingFields'
import { SlotDetails } from '@/components/calendar/SlotDetails'
import { DocumentsBlock } from '@/components/documents/DocumentsBlock'
import {
  bannersHref,
  isBundled,
  type CalendarSlot,
} from '@/components/calendar/types'
import { FormDrawer } from '@/components/forms/CreateDrawer'
import { MoneyAction } from '@/components/payments/MoneyAction'
import { PaymentForm } from '@/components/payments/PaymentForm'
import { PaymentParts, RemovalHint } from '@/components/payments/PaymentParts'
import { PaymentRow } from '@/components/payments/PaymentRow'
import { Badge } from '@/components/ui/Badge'
import { ReportsBlock } from '@/components/reports/ReportsBlock'
import { Button } from '@/components/ui/Button'
import type { ReportRow } from '@/lib/data/clientReports'
import type { CostRow } from '@/lib/data/costs'
import type { DocumentRow } from '@/lib/data/documents'
import { Block, Item } from '@/components/ui/DetailBlock'
import { FormError } from '@/components/ui/FormError'
import { Modal } from '@/components/ui/Modal'
import { useToast } from '@/components/ui/Toast'
import { showText } from '@/lib/banners'
import { cn } from '@/lib/cn'
import type { OrderPlan, PlanItem } from '@/lib/data/plans'
import { formatDay, formatMoment } from '@/lib/dates'
import { VERDICT, checkFact } from '@/lib/facts'
import { formatPercent, formatSum } from '@/lib/forms'
import { moneyOf, sumMoney } from '@/lib/orderPlan'
import type { OrderCatalog } from '@/lib/orders'
import { unitCount } from '@/lib/packages'
import { can, type Role } from '@/lib/roles'
import { safeAction } from '@/lib/safeAction'
import { longDay } from '@/lib/week'
import { AddPosition } from './AddPosition'
import { Kpi } from './Kpi'
import { PaymentDue } from './PaymentDue'
import { OrderBadge } from './PlansView'
import { OrderStatus } from './parts'
import { shortDay } from './shortDay'

interface Props {
  plan: OrderPlan
  /** null — рекламодателю раздел не показываем. */
  reports: ReportRow[] | null
  /** null — затраты этой роли не показываем. */
  costs: CostRow[] | null
  /** null — документы этой роли не показываем. */
  documents: DocumentRow[] | null
  role: Role
  today: string
  /** Справочники для правки; null — заказ только смотрят. */
  editing: {
    formats: FormatChoice[]
    managers: ManagerChoice[]
    advertisers: AdvertiserChoice[]
    contracts: ContractChoice[]
    catalog: OrderCatalog
    currentUserId: string
  } | null
}

/** Карточка заказа: итоги, позиции с публикациями и услугами. */
export function PlanDetails({
  plan,
  reports,
  costs,
  documents,
  role,
  today,
  editing,
}: Props) {
  const { summary: s, items } = plan
  const canPay = can({ role }, 'payments.write')
  /** С позицией ушла бы затрата: её или, если позиция последняя, всего заказа. */
  const hasCosts = (item: PlanItem) =>
    !!costs?.some(
      (c) => c.itemId === item.id || (items.length === 1 && !c.itemId),
    )
  // Открытую бронь берём из свежих данных: после правки карточка обновится.
  const [openedId, setOpenedId] = useState<string | null>(null)
  const slots = items.flatMap((i) => i.slots)
  const opened = slots.find((slot) => slot.id === openedId) ?? null
  const [edit, setEdit] = useState<{
    open: boolean
    slot: CalendarSlot | null
    round: number
  }>({ open: false, slot: null, round: 0 })
  /** Что снимают: позицию, а без неё — весь заказ. */
  const [removing, setRemoving] = useState<{ item?: PlanItem } | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  /** За что вносят оплату: за услугу, а без неё — за весь заказ. */
  const [paying, setPaying] = useState<Paying | null>(null)

  return (
    <>
      <Link
        href="/orders/plans"
        className="mb-3 inline-flex items-center gap-1.5 text-[13px] font-semibold text-ink-soft hover:text-ink focus-ring"
      >
        <ArrowLeft size={15} aria-hidden="true" />
        Все заказы
      </Link>
      <PageHeader
        title={`Заказ № ${plan.number}`}
        subtitle={`${plan.advertiserName} · ${plan.campaignName}`}
      >
        <OrderBadge summary={s} />
        {editing &&
          (items.some(isBlocked) || costs?.length ? (
            <p className="max-w-[210px] text-xs leading-snug text-ink-muted">
              {items.some(hasShows)
                ? 'Внесены показы баннера — чтобы отменить заказ, сначала удалите факт'
                : items.some(isBlocked)
                  ? 'Есть факт выхода — отменить заказ нельзя'
                  : 'Внесены затраты — отменить заказ нельзя'}
            </p>
          ) : (
            <Button variant="danger" size="sm" onClick={() => setRemoving({})}>
              <Trash2 size={15} />
              Отменить заказ
            </Button>
          ))}
      </PageHeader>

      <div className="space-y-5">
        <div className="grid gap-2 sm:grid-cols-2 sm:gap-4 xl:grid-cols-4">
          <Kpi
            icon={Send}
            label="Вышло"
            value={
              s.publications
                ? `${s.released} из ${s.publications}`
                : 'Без слотов'
            }
            note={
              [
                s.missed > 0 && `не вышло: ${s.missed}`,
                s.services > 0 && `услуги: ${s.done} из ${s.services}`,
              ]
                .filter(Boolean)
                .join(' · ') || 'Считается по внесённому факту'
            }
            alert={s.missed > 0}
          />
          <Kpi
            icon={CalendarDays}
            label="Ближайшая дата"
            value={s.nextDate ? shortDay(s.nextDate) : '—'}
            note={
              s.overdue
                ? 'Прошла, а отметки о выполнении нет'
                : s.nextDate
                  ? 'Публикация или срок услуги'
                  : s.ended > 0
                    ? 'Показ баннеров закончился'
                    : 'Всё отмечено'
            }
            alert={s.overdue}
          />
          <Kpi
            icon={Coins}
            label="Сумма заказа"
            value={formatSum(s.total)}
            note={
              s.servicesAmount > 0
                ? `из них услуги ${formatSum(s.servicesAmount)}`
                : 'по всем позициям'
            }
          />
          <Kpi
            icon={Wallet}
            label="Оплачено"
            value={formatSum(s.paid)}
            note={
              s.late > 0
                ? `остаток ${formatSum(s.left)}, просрочено ${formatSum(s.late)}`
                : `остаток ${formatSum(s.left)}`
            }
            alert={s.late > 0}
          />
        </div>

        <Block title="Заказ">
          <Item label="Рекламодатель" value={plan.advertiserName} />
          <Item label="Договор" value={`№ ${plan.contractNumber}`} mono />
          {plan.agencyName && (
            <Item label="Агентство" value={plan.agencyName} wide />
          )}
          <Item label="Рекламная кампания" value={plan.campaignName} />
          <Item label="Менеджер" value={plan.managerName} />
          <PaymentDue
            orderId={plan.id}
            due={plan.paymentDue}
            summary={s}
            canEdit={!!editing}
          />
          <Item
            label="Оформлен"
            value={`${formatMoment(plan.createdAt)}, ${plan.createdBy}`}
            wide
          />
          {plan.comment && (
            <div className="sm:col-span-2">
              <dt className="eyebrow text-ink-muted">Комментарий</dt>
              <dd className="mt-1 whitespace-pre-line text-sm leading-relaxed text-ink">
                {plan.comment}
              </dd>
            </div>
          )}
        </Block>

        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2
              ref={heading}
              tabIndex={-1}
              className="font-display text-lg font-bold text-ink outline-none"
            >
              Позиции: {items.length}
            </h2>
            {editing && (
              <AddPosition
                orderId={plan.id}
                orderNumber={plan.number}
                count={items.length}
                catalog={editing.catalog}
                brand={editing.advertisers.find(
                  (a) => a.id === plan.advertiserId,
                )}
                contract={editing.contracts.find(
                  (c) => c.id === plan.contractId,
                )}
              />
            )}
          </div>
          <ul className="space-y-4">
            {items.map((item) => (
              <Position
                key={item.id}
                item={item}
                hasCosts={hasCosts(item)}
                today={today}
                canManage={!!editing}
                canPay={canPay}
                onOpen={setOpenedId}
                onRemove={() => setRemoving({ item })}
                // Другая цель стёрла бы введённое и чужую отправку.
                payable={!paying}
                onPay={() => setPaying({ itemId: item.id, name: item.name })}
              />
            ))}
          </ul>
        </section>

        <OrderPayments
          plan={plan}
          canEdit={canPay}
          canRemove={can({ role }, 'payments.remove')}
          paying={paying}
          onPaying={setPaying}
        />

        {costs && (
          <CostsBlock
            costs={costs}
            orders={[{ id: plan.id, total: s.total }]}
            adding={{
              orderId: plan.id,
              items: items.map(({ id, name }) => ({ id, name })),
            }}
            role={role}
          />
        )}

        {documents && (
          <DocumentsBlock
            documents={documents}
            issuing={{
              orderId: plan.id,
              left: Math.max(0, sumMoney([s.total, -s.paid])),
            }}
            role={role}
          />
        )}

        {reports && (
          <ReportsBlock
            target={{ orderId: plan.id }}
            agencyName={plan.agencyName}
            reports={reports}
            canEdit={can({ role }, 'reports.write')}
          />
        )}
      </div>

      <RemoveDialog
        plan={plan}
        target={removing}
        onClose={() => setRemoving(null)}
        onRemoved={() => heading.current?.focus()}
      />

      {editing && edit.slot && (
        <FormDrawer
          open={edit.open}
          onClose={() => setEdit((e) => ({ ...e, open: false }))}
          round={edit.round}
          title="Изменить бронь"
          description={`${edit.slot.formatName} · ${longDay(edit.slot.date)}`}
          icon={Pencil}
          action={updateBooking}
          submitLabel="Сохранить"
        >
          {(state) =>
            edit.slot && (
              <BookingFields
                role="staff"
                initial={edit.slot}
                state={state}
                date={edit.slot.date}
                time={edit.slot.time}
                formats={editing.formats}
                managers={editing.managers}
                advertisers={editing.advertisers}
                contracts={editing.contracts}
                currentUserId={editing.currentUserId}
              />
            )
          }
        </FormDrawer>
      )}
      <SlotDetails
        slot={opened}
        role={role}
        onClose={() => setOpenedId(null)}
        onEdit={(slot) =>
          setEdit((e) => ({ open: true, slot, round: e.round + 1 }))
        }
      />
    </>
  )
}

const hasShows = ({ services }: PlanItem) =>
  services.some((s) => s.facts?.length)
/** С позицией пропал бы факт — такие не снимают. */
const isBlocked = (item: PlanItem) =>
  item.slots.some((slot) => slot.fact) || hasShows(item)

/** За что открыта форма оплаты: услуга или, без `itemId`, весь заказ. */
interface Paying {
  itemId?: string
  name?: string
}

/** Поступления заказа: деньги идут с ранних, невышедшие — последними. */
function OrderPayments({
  plan,
  canEdit,
  canRemove,
  paying,
  onPaying,
}: {
  plan: OrderPlan
  canEdit: boolean
  canRemove: boolean
  paying: Paying | null
  onPaying: (target: Paying | null) => void
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  const { payments, summary } = plan
  // Остаток — по свежим данным: пока форма открыта, могли оплатить ещё.
  const item = plan.items.find((i) => i.id === paying?.itemId)

  // Оплатили всё — кнопка с фокусом исчезает уже после закрытия формы.
  const payable = summary.left > 0
  const wasPayable = useRef(payable)
  useEffect(() => {
    if (
      wasPayable.current &&
      !payable &&
      document.activeElement === document.body
    ) {
      heading.current?.focus()
    }
    wasPayable.current = payable
  }, [payable])

  const close = () => {
    flushSync(() => onPaying(null))
    // Оплатили всё — кнопки больше нет.
    ;(addButton.current ?? heading.current)?.focus()
  }

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2
          ref={heading}
          tabIndex={-1}
          className="font-display text-lg font-bold text-ink outline-none"
        >
          Поступления: {payments.length}
        </h2>
        {canEdit && !paying && payable && (
          <Button
            ref={addButton}
            size="sm"
            variant="secondary"
            onClick={() => onPaying({})}
          >
            <Wallet size={15} />
            Внести оплату
          </Button>
        )}
      </div>
      {plan.advance > 0 && summary.left > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-l-2 border-info bg-info/8 px-3 py-2 text-sm text-ink-soft">
          <span>Аванс договора: {formatSum(plan.advance)}</span>
          {canEdit && (
            <MoneyAction
              action={() => creditOrder(plan.id)}
              failed="Не удалось зачесть аванс. Попробуйте ещё раз."
              onDone={() => heading.current?.focus()}
            >
              Зачесть {formatSum(Math.min(plan.advance, summary.left))}
            </MoneyAction>
          )}
        </div>
      )}
      {canEdit && paying && (
        <PaymentForm
          action={addOrderPayment}
          target={{
            orderId: plan.id,
            ...(paying.itemId && { itemId: paying.itemId }),
          }}
          title={
            paying.itemId
              ? `Оплата за «${paying.name}»: осталось ${formatSum(item ? itemLeft(item) : 0)}`
              : `Оплата заказа № ${plan.number}: осталось ${formatSum(summary.left)}`
          }
          onDone={close}
        />
      )}
      {payments.length === 0 ? (
        <p className="bg-hatch px-4 py-5 text-center text-sm text-ink-muted">
          Поступлений пока нет
        </p>
      ) : (
        <ol className="divide-y divide-line rounded-xl border border-line bg-surface">
          {payments.map((p, i) => (
            <PaymentRow
              key={p.id}
              index={i + 1}
              whole={p}
              amount={p.amount}
              payment={p}
              canDelete={canRemove}
              onDeleted={() => heading.current?.focus()}
            >
              <PaymentParts
                payment={p}
                canEdit={canRemove}
                onReturned={() => heading.current?.focus()}
              />
            </PaymentRow>
          ))}
        </ol>
      )}
      {canEdit && !canRemove && payments.length > 0 && <RemovalHint />}
    </section>
  )
}

/** Сколько осталось заплатить за позицию без публикаций. */
const itemLeft = (item: PlanItem) =>
  item.slots.length ? 0 : Math.max(0, Number(item.amount) - Number(item.paid))

function Position({
  item,
  hasCosts,
  today,
  canManage,
  canPay,
  onOpen,
  onRemove,
  payable,
  onPay,
}: {
  item: PlanItem
  hasCosts: boolean
  today: string
  canManage: boolean
  canPay: boolean
  onOpen: (id: string) => void
  onRemove: () => void
  /** Форма оплаты ещё не открыта. */
  payable: boolean
  onPay: () => void
}) {
  return (
    <li className="rounded-xl border border-line bg-surface *:first:rounded-t-[11px]">
      <div className="flex flex-wrap items-start gap-x-6 gap-y-3 border-b border-line bg-paper/70 px-4 py-3">
        <div className="min-w-0 flex-1 basis-60">
          <h3 className="font-semibold text-ink [overflow-wrap:anywhere]">
            {item.isPackage && 'Пакет '}
            {item.name}
          </h3>
          <p className="text-xs text-ink-muted">
            {item.isPackage
              ? `${item.quantity.toLocaleString('ru-RU')} шт. · скидка договора не действует`
              : [
                  unitCount(item.quantity, item.unit),
                  Number(item.discount) > 0 &&
                    `скидка ${formatPercent(item.discount)}`,
                ]
                  .filter(Boolean)
                  .join(' · ')}
          </p>
        </div>
        <p className="font-display text-[17px] font-bold text-ink tnum">
          {formatSum(item.amount)}
          {item.slots.length === 0 && (
            <span className="block text-xs font-normal text-ink-muted">
              оплачено {formatSum(item.paid)}
            </span>
          )}
        </p>
        {canPay && itemLeft(item) > 0 && (
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Внести оплату за «${item.name}»`}
            onClick={onPay}
            disabled={!payable}
          >
            <Wallet size={15} />
            Оплата
          </Button>
        )}
        {canManage &&
          (isBlocked(item) || hasCosts ? (
            <p className="max-w-[210px] text-xs leading-snug text-ink-muted">
              {hasShows(item)
                ? 'Внесены показы баннера — чтобы снять позицию, сначала удалите факт'
                : `${isBlocked(item) ? 'Есть факт выхода' : 'Внесены затраты'} — снять позицию нельзя`}
            </p>
          ) : (
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Снять позицию «${item.name}»`}
              onClick={onRemove}
            >
              <Trash2 size={15} />
              Снять
            </Button>
          ))}
      </div>

      {item.slots.length > 0 && (
        <ul className="divide-y divide-line">
          {item.slots.map((slot) => (
            <li key={slot.id}>
              <button
                type="button"
                onClick={() => onOpen(slot.id)}
                className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 px-4 py-3 text-left text-sm transition-colors hover:bg-indigo-50/40 focus-ring sm:grid-cols-[150px_minmax(0,1fr)_auto_auto]"
              >
                <span
                  className={cn(
                    'font-semibold tnum',
                    slot.date < today ? 'text-ink-muted' : 'text-ink',
                  )}
                >
                  {shortDay(slot.date)} · {slot.time}
                </span>
                <span className="order-last col-span-2 flex min-w-0 items-center gap-2 text-ink-soft sm:order-none sm:col-span-1">
                  <span
                    className="h-2.5 w-2.5 shrink-0"
                    style={{ background: slot.color }}
                  />
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    {slot.formatName}
                  </span>
                </span>
                <span className="order-last col-span-2 text-xs text-ink-muted tnum sm:order-none sm:col-span-1 sm:text-right">
                  {isBundled(slot)
                    ? 'в составе пакета'
                    : `${formatSum(slot.amount)} · оплачено ${formatSum(slot.paid)}`}
                </span>
                {slot.fact ? (
                  <FactBadge slot={slot} />
                ) : (
                  <OrderStatus status={slot.status} />
                )}
              </button>
            </li>
          ))}
        </ul>
      )}

      {item.services.length > 0 && (
        <ul
          className={cn(
            'divide-y divide-line',
            item.slots.length > 0 && 'border-t border-line',
          )}
        >
          {item.services.map((service) => (
            <ServiceRow
              key={service.id}
              service={service}
              today={today}
              canManage={canManage}
            />
          ))}
        </ul>
      )}
    </li>
  )
}

function FactBadge({ slot }: { slot: CalendarSlot }) {
  const { label, tone } = VERDICT[checkFact(slot, slot.fact).verdict]
  return (
    <Badge tone={tone} dot>
      {slot.fact?.outcome === 'published' && label !== VERDICT.matched.label
        ? `Вышла · ${label.toLowerCase()}`
        : label}
    </Badge>
  )
}

function ServiceRow({
  service: s,
  today,
  canManage,
}: {
  service: PlanItem['services'][number]
  today: string
  canManage: boolean
}) {
  const toast = useToast()
  const [pending, start] = useTransition()
  const done = s.doneAt !== null
  const late = !done && s.dueDate < today

  const toggle = () =>
    start(async () => {
      const result = await safeAction(
        setServiceDone(s.id, !done),
        'Не удалось сохранить отметку. Попробуйте ещё раз.',
      )
      if (result.ok) toast.success(result.message ?? 'Сохранено')
      else toast.error(result.error ?? 'Не удалось сохранить отметку')
    })

  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-sm">
      <span className="min-w-0 flex-1 basis-60">
        <span className="block font-semibold text-ink [overflow-wrap:anywhere]">
          {s.name}
        </span>
        <span className="block text-xs text-ink-muted">
          {[
            unitCount(s.quantity, s.unit),
            s.note,
            s.startDate && showText(s.startDate, s.dueDate),
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
        {s.facts && s.startDate && (
          <span className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs">
            <FactLine
              banner={{
                units: s.quantity,
                startDate: s.startDate,
                endDate: s.dueDate,
                facts: s.facts,
              }}
              today={today}
            />
            <Link
              href={bannersHref(s.startDate)}
              className="font-semibold text-indigo-600 underline-offset-2 hover:underline focus-ring"
            >
              В календаре баннеров
            </Link>
          </span>
        )}
      </span>
      <span
        className={cn(
          'text-xs tnum',
          done
            ? 'text-success'
            : // Показ кончается сам: прошедший день — не сорванный срок.
              late && !s.startDate
              ? 'text-danger'
              : 'text-ink-muted',
        )}
      >
        {s.doneAt
          ? `Выполнено ${formatMoment(s.doneAt)}${s.doneBy && `, ${s.doneBy}`}`
          : s.startDate
            ? late && !s.facts && 'Показ закончился'
            : `Срок ${formatDay(s.dueDate)}${late ? ' — прошёл' : ''}`}
      </span>
      {canManage && (
        // Одна кнопка на оба состояния: фокус остаётся на месте.
        <Button
          size="sm"
          variant="secondary"
          aria-pressed={done}
          aria-label={`Выполнено: ${s.name}`}
          onClick={toggle}
          disabled={pending}
        >
          <Check size={15} className={cn(!done && 'opacity-30')} />
          {pending ? 'Сохраняем…' : done ? 'Снять отметку' : 'Выполнено'}
        </Button>
      )}
    </li>
  )
}

/** Подтверждение: что именно пропадёт вместе с позицией или заказом. */
function RemoveDialog({
  plan,
  target,
  onClose,
  onRemoved,
}: {
  plan: OrderPlan
  target: { item?: PlanItem } | null
  onClose: () => void
  onRemoved: () => void
}) {
  const router = useRouter()
  const toast = useToast()
  const [pending, start] = useTransition()
  const [error, setError] = useState('')
  // Пока окно закрывается, в нём остаётся последнее содержимое.
  const [last, setLast] = useState(target)
  if (target && last !== target) setLast(target)
  const shown = target ?? last

  // Данные — свежие: после отказа сервера страница уже обновилась.
  const item = shown?.item && plan.items.find((i) => i.id === shown.item?.id)
  // Последняя позиция уходит вместе с заказом — так и называем.
  const whole = !shown?.item || (!!item && plan.items.length === 1)
  const items = item ? [item] : whole ? plan.items : []
  const publications = items.reduce((n, i) => n + i.slots.length, 0)
  const services = items.flatMap((i) => i.services)
  const done = services.filter((s) => s.doneAt)
  const money = moneyOf(plan.payments, items)
  const returned = sumMoney(money.map((p) => Number(p.amount)))

  const close = () => {
    if (pending) return
    setError('')
    onClose()
  }
  const remove = () => {
    // Ровно то, что показано в окне: разойдётся с базой — сервер переспросит.
    const seen = {
      items: plan.items.map((i) => i.id),
      done: done.map((s) => s.id),
      paid: money.map((p) => p.id),
    }
    start(async () => {
      const result = await safeAction(
        shown?.item
          ? removeOrderItem(plan.id, shown.item.id, seen)
          : cancelOrder(plan.id, seen),
        'Сервер не ответил. Обновите страницу и проверьте заказ, прежде чем повторять.',
      )
      if (!result.ok) {
        setError(result.error ?? 'Не удалось снять')
        return
      }
      toast.success(result.message ?? 'Снято')
      setError('')
      onClose()
      if (whole) router.push('/orders/plans')
      else onRemoved()
    })
  }

  return (
    <Modal
      open={target !== null}
      onClose={close}
      size="sm"
      icon={Trash2}
      title={
        whole
          ? `Отменить заказ № ${plan.number}?`
          : `Снять позицию «${shown?.item?.name}»?`
      }
      footer={
        <>
          <Button variant="secondary" onClick={close} disabled={pending}>
            Оставить
          </Button>
          <Button variant="danger" onClick={remove} disabled={pending}>
            {pending
              ? 'Снимаем…'
              : whole
                ? 'Да, отменить заказ'
                : 'Да, снять позицию'}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm text-ink-soft">
        {whole && shown?.item && (
          <p>Это последняя позиция: вместе с ней отменится весь заказ.</p>
        )}
        <p>
          Удалятся публикации: {publications}, услуги: {services.length}, а с
          ними и загруженные материалы. Слоты освободятся. Вернуть нельзя.
        </p>
        {returned > 0 && (
          <p className="border-l-2 border-info bg-info/8 px-3 py-2 text-ink">
            В аванс договора вернётся {formatSum(returned)}.
          </p>
        )}
        {done.length > 0 && (
          <p className="border-l-2 border-warning bg-warning/8 px-3 py-2 text-warning">
            Уже выполнено: {done.map((s) => s.name).join(', ')}. Отметки тоже
            пропадут.
          </p>
        )}
        {error && <FormError>{error}</FormError>}
      </div>
    </Modal>
  )
}
