'use client'

import { useEffect, useRef, useState } from 'react'
import { Plus } from 'lucide-react'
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
import { contractsFor } from '@/lib/agencies'
import { CONTRACT_STATUS, contractHint } from '@/lib/contracts'
import type { OfferListRow } from '@/lib/data/offers'
import { formatDay, formatPeriod } from '@/lib/dates'
import { formatPercent, solidSum, type FormState } from '@/lib/forms'
import { MAX_POSITIONS, orderTotal, type OrderCatalog } from '@/lib/orders'
import { ROLE_INFO } from '@/lib/roles'
import { OrderPositionRow } from './OrderPositionRow'
import {
  emptyPosition,
  newRequestKey,
  nextDue,
  offerPositions,
  positionQuote,
  shownSlots,
  suggestedDue,
  toRequest,
  type PositionState,
} from './orderForm'
import { todayTashkent } from '@/lib/week'
import { useSlotChecks } from './useSlotChecks'

export interface OrderFieldsProps {
  state: FormState
  catalog: OrderCatalog
  managers: ManagerChoice[]
  advertisers: AdvertiserChoice[]
  contracts: ContractChoice[]
  currentUserId: string
  /** Принятое КП, из которого оформляют заказ. */
  offer?: Pick<
    OfferListRow,
    'id' | 'number' | 'advertiserId' | 'campaign' | 'rows'
  >
}

/** С чего начинается форма: пусто или из принятого КП. */
function startOf(
  offer: OrderFieldsProps['offer'],
  catalog: OrderCatalog,
  advertisers: AdvertiserChoice[],
  contracts: ContractChoice[],
) {
  if (!offer) {
    return {
      advertiserId: '',
      contract: undefined,
      positions: [emptyPosition(0)],
      lastKey: 0,
    }
  }
  // Агентство, новый клиент и бренд без договора: выберут в форме.
  const brand = advertisers.find(
    (a) => a.id === offer.advertiserId && a.kind === 'brand',
  )
  const own = brand ? contractsFor(brand.id, contracts) : []
  return {
    advertiserId: own.length ? offer.advertiserId! : '',
    contract: own.length === 1 ? own[0] : undefined,
    ...offerPositions(offer.rows, catalog),
  }
}

/** Поля заказа: клиент и договор → позиции с датами → итог. */
export function OrderFields({
  state: { errors },
  catalog,
  managers,
  advertisers,
  contracts,
  currentUserId,
  offer,
}: OrderFieldsProps) {
  // Один на открытую форму: по нему сервер узнаёт повтор отправки.
  const [requestKey] = useState(newRequestKey)
  const [start] = useState(() =>
    startOf(offer, catalog, advertisers, contracts),
  )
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

  const slots = positions.flatMap((p) => shownSlots(p, catalog))
  const { clock, late, outOfTerm } = useSlotChecks(slots, contract)
  // Дедлайн мог пройти, пока форму заполняли: тогда о причине просит сервер.
  const askReason = late || !!errors?.reason

  const quotes = positions.map((p) => positionQuote(p, catalog, discount))
  const total = quotes.reduce((sum, q) => sum + (q?.amount ?? 0), 0)
  const uncounted = quotes.filter((q) => q?.amount == null).length

  return (
    <>
      <input type="hidden" name="requestKey" value={requestKey} />
      <input type="hidden" name="offerId" value={offer?.id ?? ''} />
      {offer && (
        <p className="border-l-2 border-info bg-info/8 px-3 py-2 text-sm text-ink-soft">
          Состав и суммы — из принятого КП № {offer.number}.{' '}
          {start.advertiserId
            ? 'Осталось назначить даты и выбрать договор.'
            : 'Осталось выбрать клиента, договор и даты. Новому клиенту сначала заведите карточку и договор.'}
        </p>
      )}
      {/* Сервер считает сам и сверяет: не разошлось ли с тем, что видно. */}
      <input type="hidden" name="total" value={orderTotal(quotes)} />
      <input
        type="hidden"
        name="positions"
        value={JSON.stringify(positions.map((p) => toRequest(p, catalog)))}
      />

      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Рекламодатель" required error={errors?.advertiserId}>
          <SelectField
            name="advertiserId"
            placeholder="Выберите рекламодателя"
            value={advertiserId}
            onChange={pickAdvertiser}
            emptyText="Нет рекламодателей с договорами"
            // Без договора заказ не оформить, отключённым не продаём, а
            // агентство — сторона договора, не бренд.
            options={advertisers
              .filter(
                (a) =>
                  a.kind === 'brand' &&
                  a.status === 'active' &&
                  contractsFor(a.id, contracts).length > 0,
              )
              .map((a) => ({ value: a.id, label: a.name }))}
          />
        </Field>
        <Field
          label="Договор"
          required
          error={errors?.contractId}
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
          error={errors?.campaignName}
          hint="Покажется в каждой публикации заказа."
        >
          <Input
            name="campaignName"
            value={campaignName}
            maxLength={300}
            onChange={(e) => setCampaignName(e.target.value)}
          />
        </Field>
        <Field label="Менеджер" required error={errors?.managerId}>
          <SelectField
            name="managerId"
            placeholder="Выберите сотрудника"
            defaultValue={
              managers.some((m) => m.id === currentUserId) ? currentUserId : ''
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
          error={errors?.paymentDue}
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
            invalid={!!errors?.paymentDue}
          />
        </Field>
      </div>

      {/* min-w-0: иначе длинное название позиции распирает панель вбок. */}
      <fieldset className="min-w-0 space-y-3">
        <legend className="text-[11.5px] font-bold uppercase tracking-[0.06em] text-ink-soft">
          Позиции <span className="text-danger">*</span>
        </legend>
        {positions.length > 0 && (
          <ul ref={list} className="space-y-4">
            {positions.map((position, i) => (
              <OrderPositionRow
                key={position.row}
                index={i}
                position={position}
                positions={positions}
                quote={quotes[i]}
                hasDiscount={discount > 0}
                catalog={catalog}
                errors={errors}
                now={clock}
                fileRequired={!!brand?.creativeRequired}
                brandId={advertiserId}
                newKey={newKey}
                onChange={change}
                onRemove={() => remove(position.row)}
              />
            ))}
          </ul>
        )}
        {errors?.positions && (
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

      {askReason && (
        <Field
          label="Почему позже дедлайна"
          required
          hint="Одна на заказ: останется в истории каждой поздней публикации. Рекламодатель её не видит."
          error={errors?.reason}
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
      <OverReason error={errors?.overReason} />

      <Field label="Комментарий" error={errors?.comment}>
        <Textarea name="comment" rows={3} maxLength={1000} />
      </Field>

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-lg border border-line bg-paper/70 px-4 py-3">
        <span>
          <span className="eyebrow block text-ink-muted">Итого</span>
          <span className="text-xs text-ink-muted">
            {`Публикаций: ${slots.length}`}
            {uncounted > 0 && ` · позиций без суммы: ${uncounted}`}
          </span>
        </span>
        <span className="font-display text-lg font-bold text-ink tnum">
          {uncounted > 0 && uncounted === positions.length
            ? '—'
            : solidSum(total)}
        </span>
      </div>
    </>
  )
}
