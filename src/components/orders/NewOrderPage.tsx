'use client'

import {
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react'
import { useRouter } from 'next/navigation'
import { Plus } from 'lucide-react'
import { createOrder } from '@/app/actions/orders'
import type {
  AdvertiserChoice,
  ContractChoice,
  ManagerChoice,
} from '@/components/calendar/BookingFields'
import { OverReason } from '@/components/forms/OverReason'
import { Button } from '@/components/ui/Button'
import { DatePicker } from '@/components/ui/DatePicker'
import { Field, Input, Textarea } from '@/components/ui/Field'
import { FormError } from '@/components/ui/FormError'
import { SelectField } from '@/components/ui/SelectField'
import { useToast } from '@/components/ui/Toast'
import { contractsFor } from '@/lib/agencies'
import { cn } from '@/lib/cn'
import { CONTRACT_STATUS, contractHint } from '@/lib/contracts'
import type { OfferToOrder } from '@/lib/data/offers'
import { formatDay, formatPeriod } from '@/lib/dates'
import { useDraftRef, useFocusFirstError } from '@/lib/draft'
import { formatPercent, solidSum, type FormState } from '@/lib/forms'
import { MAX_POSITIONS, orderTotal, type OrderCatalog } from '@/lib/orders'
import { ROLE_INFO } from '@/lib/roles'
import { safeAction } from '@/lib/safeAction'
import { useLeaveGuard } from '@/lib/useLeaveGuard'
import { todayTashkent } from '@/lib/week'
import { PositionProduct, PositionSchedule } from './OrderPositionRow'
import { OrderChecks, OrderPrice } from './OrderSummary'
import {
  checkAlerts,
  emptyPosition,
  fieldErrors,
  findTarget,
  newRequestKey,
  nextDue,
  orderBrands,
  orderMoney,
  orderStart,
  placesToCheck,
  positionQuote,
  shownSlots,
  suggestedDue,
  toRequest,
  waitingCount,
  type PositionState,
  type SentOrder,
} from './orderForm'
import { LOST, submitOrder } from './submitOrder'
import { useAvailability } from './useAvailability'
import { useSlotChecks } from './useSlotChecks'

export interface NewOrderProps {
  catalog: OrderCatalog
  managers: ManagerChoice[]
  advertisers: AdvertiserChoice[]
  contracts: ContractChoice[]
  currentUserId: string
  /** Из адреса: '' — не передали. */
  client: string
  product: string
  /** Когда выходит первая публикация продукта. */
  date?: string
  time?: string
  /** Принятое КП, из которого оформляют заказ. */
  offer: OfferToOrder | null
  /** Почему КП из ссылки не подошло. */
  offerRefusal: string
}

/**
 * Страница «Новый заказ». Форма живёт до успеха: записанную сменяет новая, с
 * новым ключом, — иначе следующий заказ сервер принял бы за повтор. Другие
 * параметры адреса и другой человек — тоже новая форма, об этом заботится `key`
 * у страницы.
 */
export function NewOrderPage(props: NewOrderProps) {
  const [round, next] = useReducer((n: number) => n + 1, 0)
  return <OrderForm key={round} {...props} onReset={next} />
}

function OrderForm({
  catalog,
  managers,
  advertisers,
  contracts,
  currentUserId,
  onReset,
  ...asked
}: NewOrderProps & { onReset: () => void }) {
  const router = useRouter()
  const toast = useToast()
  const formRef = useDraftRef()
  // Один на форму: по нему сервер узнаёт повтор отправки.
  const [requestKey] = useState(newRequestKey)
  // КП запоминаем: обновление страницы не должно оторвать от него заказ. Занятое
  // КП сервер назовёт сам.
  const [start] = useState(() => ({
    ...orderStart({ ...asked, catalog, advertisers, contracts }),
    offer: asked.offer,
    offerRefusal: asked.offerRefusal,
  }))
  const { offer } = start
  const [advertiserId, setAdvertiserId] = useState(start.advertiserId)
  const [contractId, setContractId] = useState(start.contract?.id ?? '')
  const [campaignName, setCampaignName] = useState(
    offer?.campaign || start.contract?.campaignName || '',
  )
  const [due, setDue] = useState(() =>
    suggestedDue(start.contract, todayTashkent()),
  )
  // Поле причины то есть, то нет — смотря по датам: текст держим здесь.
  const [reason, setReason] = useState('')
  const [positions, setPositions] = useState<PositionState[]>(start.positions)
  // Ключи позиций, публикаций и услуг: по ним возвращаются ошибки сервера.
  const lastKey = useRef(start.lastKey)
  const newKey = () => ++lastKey.current

  const brand = advertisers.find((a) => a.id === advertiserId)
  const contract = contracts.find((c) => c.id === contractId)
  const discount = Number(contract?.discount ?? 0)

  /* ------------------------------ отправка ------------------------------ */

  // Страницу закрыли или скрыли — ответ не должен увести с другой.
  const here = useRef(false)
  // Заказ записан, карточка открывается. Если страницу при этом спрячут, а не
  // закроют, вернуться должны к новой форме.
  const done = useRef(false)
  useLayoutEffect(() => {
    here.current = true
    return () => {
      here.current = false
      if (done.current) onReset()
    }
  }, [onReset])

  const { check, recheck } = useAvailability(placesToCheck(positions, catalog))
  const [waitUpload, setWaitUpload] = useState(false)
  // Ошибки сервера — о том, что ушло вместе с ними.
  const [state, setState] = useState<FormState & { sent?: SentOrder }>({})
  const [sending, setSending] = useState(false)
  const inFlight = useRef(false)
  const staying = useLeaveGuard(formRef, {
    off: !!state.ok,
    body: sending
      ? 'Заказ уже отправлен, итог придёт уведомлением. Если сервер его не примет, введённое пропадёт.'
      : 'Введённое в заказ пропадёт.',
  })
  // Без `useActionState`: пока идёт его действие, React придерживает и переходы,
  // и уйти со страницы было бы нельзя до ответа сервера.
  const send = async (fd: FormData) => {
    if (inFlight.current) return
    inFlight.current = true
    setSending(true)
    const fields = {
      advertiserId,
      contractId,
      campaignName,
      paymentDue: due,
      reason,
    }
    try {
      const result = await submitOrder({
        send: () => safeAction(createOrder({}, fd), LOST),
        here: async () => (await staying()) && here.current,
        toast,
        open: (id) => {
          done.current = true
          // replace: «Назад» из карточки не вернёт на уже записанную форму.
          router.replace(id ? `/orders/plans/${id}` : '/orders/plans')
        },
        reset: onReset,
        recheck,
      })
      setState({ ...result, sent: { positions, fields } })
    } catch (err) {
      // Сессия кончилась: переход на вход Next ждёт из отрисовки.
      setState(() => {
        throw err
      })
    } finally {
      inFlight.current = false
      setSending(false)
    }
  }
  // После успеха открывается карточка: второй раз нажимать уже нечего.
  const busy = sending || !!state.ok
  useFocusFirstError(formRef, state)

  // Отправляем сами, а не через `action`: React после него сбросил бы форму.
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (busy) return
    // Файл ещё грузится — его описания в форме пока нет.
    if (event.currentTarget.querySelector('[data-uploading]')) {
      setWaitUpload(true)
      return
    }
    setWaitUpload(false)
    send(new FormData(event.currentTarget))
  }

  /* ------------------------------- выбор -------------------------------- */

  const pickContract = (id: string) => {
    const next = contracts.find((c) => c.id === id)
    // Название кампании — из договора, если его не меняли руками.
    if (!campaignName.trim() || campaignName === contract?.campaignName) {
      setCampaignName(next?.campaignName ?? '')
    }
    setDue(nextDue(due, contract, next, todayTashkent()))
    setContractId(id)
  }
  const pickAdvertiser = (id: string) => {
    setAdvertiserId(id)
    const list = contractsFor(id, contracts)
    // Прежний договор — чужой. Единственный у нового бренда выбираем сами.
    pickContract(list.length === 1 ? list[0].id : '')
  }

  const list = useRef<HTMLUListElement>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  // Куда перейдёт фокус: новая позиция, соседняя с убранной или «Добавить».
  const focusRow = useRef<number | 'add' | null>(null)
  useEffect(() => {
    const target = focusRow.current
    if (target === null) return
    focusRow.current = null
    if (target === 'add') addButton.current?.focus()
    else {
      list.current
        ?.querySelector<HTMLElement>(`[data-row="${target}"] button`)
        ?.focus()
    }
  }, [positions])

  const change = (next: PositionState) =>
    setPositions((all) => all.map((p) => (p.row === next.row ? next : p)))
  const add = () => {
    const row = newKey()
    focusRow.current = row
    setPositions([...positions, emptyPosition(row)])
  }
  const remove = (row: number) => {
    const at = positions.findIndex((p) => p.row === row)
    const rest = positions.filter((p) => p.row !== row)
    focusRow.current = rest[Math.min(at, rest.length - 1)]?.row ?? 'add'
    setPositions(rest)
  }

  /* ------------------------------ проверки ------------------------------ */

  const slots = positions.flatMap((p) => shownSlots(p, catalog))
  const { clock, late, lateCount, outOfTerm } = useSlotChecks(slots, contract)
  const errors = fieldErrors(
    state.errors,
    state.sent,
    {
      positions,
      fields: {
        advertiserId,
        contractId,
        campaignName,
        paymentDue: due,
        reason,
      },
    },
    check,
  )
  // Дедлайн мог пройти, пока форму заполняли: тогда о причине просит сервер.
  const askReason = late || !!errors.reason

  const quotes = positions.map((p) => positionQuote(p, catalog, discount))
  const money = orderMoney(quotes)
  const blocked =
    check.status === 'done' ? checkAlerts(check.blocked, positions) : []
  const over =
    check.status === 'done'
      ? checkAlerts(
          Object.fromEntries(
            Object.entries(check.over).map(([key, text]) => [
              `slots.${key}`,
              text,
            ]),
          ),
          positions,
        )
      : []
  const soft = [
    ...(lateCount
      ? [
          `Дедлайн прошёл, публикаций: ${lateCount}. Записать можно, если указать причину.`,
        ]
      : []),
    ...over.map((text) => `${text}. Записать можно, если указать причину.`),
  ]
  const warnings = blocked.length + soft.length
  const checks = useRef<HTMLElement>(null)
  const chosen = positions.filter((p) => findTarget(p.target, catalog))

  return (
    <form
      ref={formRef}
      onSubmit={submit}
      noValidate
      className="max-lg:space-y-4 lg:grid lg:grid-cols-[minmax(0,1.6fr)_minmax(300px,1fr)] lg:items-start lg:gap-4"
    >
      <input type="hidden" name="requestKey" value={requestKey} />
      <input type="hidden" name="offerId" value={offer?.id ?? ''} />
      {/* Сервер считает сам и сверяет: не разошлось ли с тем, что видно. */}
      <input type="hidden" name="total" value={orderTotal(quotes)} />
      <input
        type="hidden"
        name="positions"
        value={JSON.stringify(positions.map((p) => toRequest(p, catalog)))}
      />

      <div className="min-w-0 space-y-4">
        <Panel title="1. Клиент и продукт">
          {offer && (
            <p className="border-l-2 border-info bg-info/8 px-3 py-2 text-sm text-ink-soft">
              Состав и суммы — из принятого КП № {offer.number}.{' '}
              {start.advertiserId
                ? 'Осталось назначить даты и выбрать договор.'
                : 'Осталось выбрать клиента, договор и даты. Новому клиенту сначала заведите карточку и договор.'}
            </p>
          )}
          {[start.offerRefusal, ...start.notices]
            .filter(Boolean)
            .map((text) => (
              <p
                key={text}
                className="border-l-2 border-warning bg-warning/8 px-3 py-2 text-sm text-warning"
              >
                {text}
              </p>
            ))}

          <div className="grid gap-x-3 gap-y-4 sm:grid-cols-2">
            <Field label="Рекламодатель" required error={errors.advertiserId}>
              <SelectField
                name="advertiserId"
                placeholder="Выберите рекламодателя"
                value={advertiserId}
                onChange={pickAdvertiser}
                emptyText="Нет рекламодателей с договорами"
                options={orderBrands(advertisers, contracts).map((a) => ({
                  value: a.id,
                  label: a.name,
                }))}
              />
            </Field>
            <Field
              label="Договор"
              required
              error={errors.contractId}
              warning={
                !contract
                  ? undefined
                  : contract.status !== 'active'
                    ? `Договор ${CONTRACT_STATUS[contract.status].label.toLowerCase()}.`
                    : outOfTerm
                      ? `Есть публикации вне срока договора: ${formatPeriod(contract.startDate, contract.endDate)}.`
                      : undefined
              }
              hint={
                !advertiserId
                  ? 'Сначала выберите рекламодателя.'
                  : contract &&
                    [
                      contract.agencyName &&
                        `Договор агентства ${contract.agencyName}.`,
                      discount
                        ? `Скидка ${formatPercent(discount)} — на отдельные позиции, на пакеты не действует.`
                        : 'Без скидки.',
                    ]
                      .filter(Boolean)
                      .join(' ')
              }
            >
              <SelectField
                name="contractId"
                placeholder="Выберите договор"
                value={contractId}
                onChange={pickContract}
                disabled={!advertiserId}
                emptyText="Договоров пока нет"
                options={contractsFor(advertiserId, contracts).map((c) => ({
                  value: c.id,
                  label: `№ ${c.number}`,
                  hint: contractHint(c),
                }))}
              />
            </Field>
            <Field
              label="Рекламная кампания"
              required
              error={errors.campaignName}
              hint="Покажется в каждой публикации заказа."
            >
              <Input
                name="campaignName"
                value={campaignName}
                maxLength={300}
                onChange={(e) => setCampaignName(e.target.value)}
              />
            </Field>
            <Field label="Менеджер" required error={errors.managerId}>
              <SelectField
                name="managerId"
                placeholder="Выберите сотрудника"
                defaultValue={
                  managers.some((m) => m.id === currentUserId)
                    ? currentUserId
                    : ''
                }
                options={managers.map((m) => ({
                  value: m.id,
                  label: m.name,
                  hint: ROLE_INFO[m.role].label,
                }))}
              />
            </Field>
            <Field
              label="Оплатить до"
              error={errors.paymentDue}
              hint={
                due
                  ? 'После этой даты остаток станет просрочкой.'
                  : contract?.paymentDate
                    ? `В договоре — ${formatDay(contract.paymentDate)}. Без даты долг просрочкой не станет.`
                    : 'Без даты долг просрочкой не станет.'
              }
            >
              <DatePicker
                name="paymentDue"
                value={due}
                onChange={setDue}
                clearable
                invalid={!!errors.paymentDue}
              />
            </Field>
            <Field label="Комментарий" error={errors.comment}>
              <Textarea
                name="comment"
                rows={1}
                maxLength={1000}
                className="min-h-11"
              />
            </Field>
          </div>

          {/* min-w-0: иначе длинное название продукта распирает блок вбок. */}
          <fieldset className="min-w-0 space-y-3 border-t border-line pt-4">
            <legend className="sr-only">Продукты заказа</legend>
            {positions.length > 0 && (
              <ul ref={list} className="space-y-4">
                {positions.map((position, i) => (
                  <li key={position.row} data-row={position.row}>
                    <PositionProduct
                      index={i}
                      position={position}
                      catalog={catalog}
                      errors={errors}
                      newKey={newKey}
                      onChange={change}
                      onRemove={() => remove(position.row)}
                    />
                  </li>
                ))}
              </ul>
            )}
            {errors.positions && (
              <div data-invalid tabIndex={-1} className="outline-none">
                <FormError>{errors.positions}</FormError>
              </div>
            )}
            <Button
              ref={addButton}
              variant="secondary"
              size="sm"
              onClick={add}
              disabled={positions.length >= MAX_POSITIONS}
            >
              <Plus size={15} />
              Добавить позицию
            </Button>
          </fieldset>
        </Panel>

        <Panel title="2. График обязательств">
          {chosen.length === 0 ? (
            <p className="text-sm text-ink-muted">
              Выберите продукт — здесь появятся его даты, сроки и сумма.
            </p>
          ) : (
            <ul className="space-y-3">
              {positions.map((position, i) => {
                const target = findTarget(position.target, catalog)
                if (!target) return null
                const name =
                  target.kind === 'package'
                    ? `Пакет ${target.pkg.name}`
                    : target.format.name
                return (
                  <li
                    key={position.row}
                    className="space-y-4 rounded-lg border border-line p-3 sm:p-3.5"
                  >
                    <h3 className="text-sm font-bold text-ink [overflow-wrap:anywhere]">
                      {i + 1}. {name}
                    </h3>
                    <PositionSchedule
                      position={position}
                      positions={positions}
                      quote={quotes[i]}
                      hasDiscount={discount > 0}
                      catalog={catalog}
                      errors={errors}
                      now={clock}
                      fileRequired={!!brand?.creativeRequired}
                      brandId={advertiserId}
                      onChange={change}
                    />
                  </li>
                )
              })}
            </ul>
          )}
        </Panel>
      </div>

      {/* На телефоне блок и полоса с кнопкой — прямо в форме: так полоса
          прилипает к низу экрана на всей её высоте. */}
      <div className="max-lg:contents lg:sticky lg:top-[83px] lg:max-h-[calc(100dvh-99px)] lg:scroll-pb-24 lg:overflow-y-auto lg:rounded-xl lg:border lg:border-line lg:bg-surface">
        <Panel
          ref={checks}
          title="3. Проверка и цена"
          className="lg:border-0 lg:pb-3"
        >
          <OrderPrice money={money} discount={discount} />
          <div className="border-t border-line pt-3">
            <OrderChecks
              check={check}
              blocked={blocked}
              soft={soft}
              waiting={waitingCount(positions, catalog)}
              onRetry={recheck}
            />
          </div>
          {askReason && (
            <Field
              label="Почему позже дедлайна"
              required
              hint="Одна на заказ: останется в истории каждой поздней публикации. Рекламодатель её не видит."
              error={errors.reason}
            >
              <Textarea
                name="reason"
                rows={2}
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </Field>
          )}
          <OverReason error={errors.overReason} ask={over.length > 0} />
          <p className="text-xs text-ink-muted">
            Заказ сохраняется целиком: если занят хоть один слот, не запишется
            ничего.
          </p>
        </Panel>
        <div
          data-order-bar
          className="space-y-3 border-line bg-surface max-lg:sticky max-lg:bottom-[calc(53px+max(6px,env(safe-area-inset-bottom)))] max-lg:z-30 max-lg:-mx-4 max-lg:border-y max-lg:px-4 max-lg:py-3 max-lg:sm:-mx-7 max-lg:sm:px-7 max-lg:side:bottom-0 lg:sticky lg:bottom-0 lg:rounded-b-xl lg:border-t lg:p-[18px]"
        >
          {waitUpload && (
            <FormError tone="warning">
              Дождитесь окончания загрузки файла.
            </FormError>
          )}
          {state.error && <FormError>{state.error}</FormError>}
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1 lg:hidden">
              <p className="text-xs text-ink-muted">К оплате</p>
              <p className="font-display text-base font-bold text-ink tnum [overflow-wrap:anywhere]">
                {money.counted ? solidSum(money.total) : '—'}
              </p>
              {(warnings > 0 || check.status === 'failed') && (
                <button
                  type="button"
                  className={cn(
                    '-mb-1.5 py-1.5 text-left text-xs font-semibold underline underline-offset-2 focus-ring',
                    blocked.length ? 'text-danger' : 'text-warning',
                  )}
                  onClick={() => {
                    checks.current?.scrollIntoView({ block: 'start' })
                    checks.current?.focus({ preventScroll: true })
                  }}
                >
                  {warnings
                    ? `Предупреждений: ${warnings}`
                    : 'Места не проверены'}
                </button>
              )}
            </div>
            <Button type="submit" disabled={busy} className="lg:w-full">
              {state.ok
                ? 'Открываем заказ…'
                : sending
                  ? 'Оформляем…'
                  : 'Оформить заказ'}
            </Button>
          </div>
        </div>
      </div>
    </form>
  )
}

/** Белый блок страницы с заголовком, как в прототипе. */
function Panel({
  ref,
  title,
  className,
  children,
}: {
  ref?: React.Ref<HTMLElement>
  title: string
  className?: string
  children: ReactNode
}) {
  return (
    <section
      ref={ref}
      tabIndex={ref ? -1 : undefined}
      aria-label={title}
      className={cn(
        'scroll-mt-20 space-y-4 rounded-xl border border-line bg-surface p-[13px] outline-none sm:p-[18px]',
        className,
      )}
    >
      <h2 className="font-display text-[17px] font-bold tracking-[-0.01em] text-ink">
        {title}
      </h2>
      {children}
    </section>
  )
}
