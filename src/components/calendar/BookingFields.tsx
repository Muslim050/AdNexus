'use client'

import { useState } from 'react'
import { OverReason } from '@/components/forms/OverReason'
import { DatePicker } from '@/components/ui/DatePicker'
import { Field, Input, Textarea } from '@/components/ui/Field'
import { FormError } from '@/components/ui/FormError'
import { MoneyInput } from '@/components/ui/MoneyInput'
import { FileDrop, FileLink } from '@/components/ui/FileDrop'
import { SelectField } from '@/components/ui/SelectField'
import { TimePicker } from '@/components/ui/TimePicker'
import type { ContractStatus } from '@/db/schema'
import type { AdvertiserKind, AdvertiserStatus } from '@/lib/advertisers'
import { contractsFor } from '@/lib/agencies'
import { BOOKING_STATUS, type BookingStatus } from '@/lib/bookings'
import { CONTRACT_STATUS, contractHint } from '@/lib/contracts'
import { useNow } from '@/lib/useNow'
import { formatDay, formatMoment, formatPeriod } from '@/lib/dates'
import { LEAD_MINUTES, bookingRule, deadlineAt } from '@/lib/deadline'
import { plannedAt } from '@/lib/facts'
import type { AttachedFile } from '@/lib/files'
import { isSingleSlot, type FormatKind } from '@/lib/formats'
import { formatPercent, formatSum, type FormState } from '@/lib/forms'
import {
  basePrice,
  requestAmount,
  suggestedAmount,
  type PriceRow,
} from '@/lib/pricing'
import { ROLE_INFO, type Role } from '@/lib/roles'
import { isBundled } from './types'

export interface FormatChoice {
  id: string
  name: string
  category: string
  channel: string | null
  kind: FormatKind
  slotsPerUnit: number
  packageOnly: boolean
  color: string
  isActive: boolean
  impressions: number
  pricePerImpression: string
  prices: PriceRow[]
}

export interface ManagerChoice {
  id: string
  name: string
  role: Role
}

export interface AdvertiserChoice {
  id: string
  kind: AdvertiserKind
  name: string
  status: AdvertiserStatus
  creativeRequired: boolean
}

export interface ContractChoice {
  id: string
  advertiserId: string
  number: string
  campaignName: string
  startDate: string | null
  endDate: string | null
  /** «Оплата до» договора. */
  paymentDate: string | null
  status: ContractStatus
  discount: string
  file: AttachedFile | null
  /** Агентство, чей это договор; у договора бренда — null. */
  agencyName: string | null
  /** Бренды, которые агентство размещает по нему сегодня. */
  brandIds: string[]
}

/** Значения брони при правке. */
export interface BookingInitial {
  id: string
  status: BookingStatus
  amount: string
  managerId: string | null
  formatId: string
  advertiserId: string | null
  contractId: string | null
  campaignName: string
  comment: string
  /** Публикация заказа: формат, клиент, договор и сумма не меняются. */
  orderId?: string | null
  orderNumber?: number | null
  inPackage?: boolean
  formatName?: string
  advertiserName?: string | null
  contractNumber?: string | null
  /** Чтобы прежний менеджер остался в списке, даже если его там уже нет. */
  managerName?: string | null
}

interface Props {
  /** Сотрудник выбирает статус, менеджера и бренд; рекламодатель — только своё. */
  role: 'staff' | 'advertiser'
  /** Правка существующей брони — поля заполнены её значениями. */
  initial?: BookingInitial
  state: FormState
  date: string
  time: string
  /** Формат новой брони, если её начали из его группы. */
  presetFormatId?: string
  formats: FormatChoice[]
  managers: ManagerChoice[]
  advertisers: AdvertiserChoice[]
  contracts: ContractChoice[]
  currentUserId: string
}

/**
 * Поля брони. Порядок: когда → кто → что → для кого. Из договора
 * подтягиваются номер, скидка, срок, файл и название кампании.
 */
export function BookingFields({
  role,
  initial,
  state,
  date,
  time,
  presetFormatId = '',
  formats,
  managers,
  advertisers,
  contracts,
  currentUserId,
}: Props) {
  const { errors } = state
  const inOrder = !!initial?.orderId
  const isAdvertiser = role === 'advertiser'
  // Рекламодателю бренд не выбирать — он у него один, из учётной записи.
  const [advertiserId, setAdvertiserId] = useState(
    initial?.advertiserId ?? (isAdvertiser ? (advertisers[0]?.id ?? '') : ''),
  )
  // Договоры бренда и его агентств. Прежний договор брони остаётся в списке,
  // даже если агентство бренд уже не ведёт: сервер его тоже примет.
  const contractsOf = (id: string) =>
    contractsFor(
      id,
      contracts,
      id === initial?.advertiserId ? initial.contractId : null,
    )
  // Единственный договор бренда выбираем сразу — и у рекламодателя тоже.
  const soleContract = (() => {
    const list = contractsOf(advertiserId)
    return list.length === 1 ? list[0] : undefined
  })()
  const [contractId, setContractId] = useState(
    initial?.contractId ?? soleContract?.id ?? '',
  )
  const [campaignName, setCampaignName] = useState(
    initial?.campaignName ?? soleContract?.campaignName ?? '',
  )
  const [formatId, setFormatId] = useState(initial?.formatId ?? presetFormatId)
  const [when, setWhen] = useState({ date, time })
  // Новой брони сумму подставляем расчётом, пока её не ввели руками. У
  // существующей сумма уже есть: перенос её не меняет, расчёт — по кнопке.
  const [amount, setAmount] = useState(
    initial && Number(initial.amount) ? String(Number(initial.amount)) : '',
  )
  const [amountTouched, setAmountTouched] = useState(!!initial)

  // Только действующие бренды с договорами: без договора слот не забронировать.
  // Агентство брендом не бывает: его договор выбирают ниже.
  // Отключённый остаётся в списке у брони, которая за ним стоит.
  const withContracts = advertisers.filter(
    (a) =>
      (a.id === initial?.advertiserId ||
        (a.status === 'active' && a.kind === 'brand')) &&
      contractsOf(a.id).length > 0,
  )
  // Файл — только у новой брони: дальше материал меняют версиями в карточке.
  const brand = advertisers.find((a) => a.id === advertiserId)
  const fileRequired = !!brand?.creativeRequired
  const brandContracts = contractsOf(advertiserId)
  const contract = contracts.find((c) => c.id === contractId)
  const format = formats.find((f) => f.id === formatId)
  // Цена — на дату публикации; null — прайса на неё нет.
  const base = format ? basePrice(format, when.date) : null
  const suggestion = suggestedAmount(format, contract?.discount, when.date)
  const shownAmount = amountTouched
    ? amount
    : suggestion === null
      ? ''
      : String(suggestion)
  // Заявке рекламодателя сумму ставит сервер — показываем, какой она станет.
  const request = format
    ? requestAmount(
        format,
        contract?.discount,
        { formatId, contractId, date: when.date },
        initial && { ...initial, date },
      ).amount
    : null
  // Перенесли на дату с другой ценой: сумму сотрудник меняет сам.
  const repriced =
    !inOrder &&
    !!initial &&
    !!format &&
    formatId === initial.formatId &&
    base !== null &&
    base !== basePrice(format, date)

  // Предупреждения: сохранить можно, но лучше проверить. Рекламодателю
  // сервер такое не пропустит — подсказка объясняет почему заранее.
  const now = useNow()
  const rule = now
    ? bookingRule({
        slot: when,
        previous: initial ? { date, time } : null,
        formatChanged: !!initial && formatId !== initial.formatId,
        staff: !isAdvertiser,
        now: plannedAt(now.date, now.time),
      })
    : null
  // Дедлайн мог пройти, пока форму заполняли: тогда о причине просит сервер.
  const askReason = !!rule?.needsReason || !!errors?.reason
  const checked = rule && (!initial || rule.moved || rule.blocked)
  const whenWarning = !checked
    ? undefined
    : rule.window === 'past'
      ? isAdvertiser
        ? 'Это время уже прошло — выберите другое.'
        : 'Это время уже прошло: бронь будет задним числом.'
      : rule.window === 'late'
        ? isAdvertiser
          ? `Бронь закрывается за ${LEAD_MINUTES / 60} часа до выхода — выберите другое время или обратитесь к менеджеру.`
          : `Дедлайн брони прошёл: ${formatMoment(deadlineAt(when))}.`
        : undefined
  const outOfTerm =
    contract &&
    ((contract.startDate && when.date < contract.startDate) ||
      (contract.endDate && when.date > contract.endDate))
  const contractWarning = !contract
    ? undefined
    : contract.status !== 'active'
      ? `Договор ${CONTRACT_STATUS[contract.status].label.toLowerCase()}.`
      : outOfTerm
        ? `Дата публикации вне срока договора: ${formatPeriod(contract.startDate, contract.endDate)}.`
        : undefined

  // Менеджер брони, которого больше нет в списке, остаётся выбранным.
  const managerOptions = managers.map((m) => ({
    value: m.id,
    label: m.name,
    hint: ROLE_INFO[m.role].label,
  }))
  if (initial?.managerId && !managers.some((m) => m.id === initial.managerId)) {
    managerOptions.push({
      value: initial.managerId,
      label: initial.managerName ?? 'Прежний менеджер',
      hint: 'Не ведёт брони — лучше выбрать другого',
    })
  }

  const pickContract = (id: string) => {
    const next = contracts.find((c) => c.id === id)
    // Название кампании — из договора, если его не меняли руками.
    if (!campaignName.trim() || campaignName === contract?.campaignName) {
      setCampaignName(next?.campaignName ?? '')
    }
    setContractId(id)
  }

  const pickAdvertiser = (id: string) => {
    setAdvertiserId(id)
    const list = contractsOf(id)
    // Единственный подходящий договор выбираем сами.
    pickContract(list.length === 1 ? list[0].id : '')
  }

  return (
    <>
      {initial && <input type="hidden" name="id" value={initial.id} />}
      <div className="grid gap-5 sm:grid-cols-[1fr_140px]">
        <Field
          label="Дата"
          required
          error={errors?.date}
          warning={whenWarning}
          hint={
            checked
              ? `Обычная бронь — до ${formatMoment(deadlineAt(when))}.`
              : undefined
          }
        >
          <DatePicker
            name="date"
            value={when.date}
            onChange={(d) => setWhen((w) => ({ ...w, date: d }))}
          />
        </Field>
        <Field label="Время" required error={errors?.time}>
          <TimePicker
            name="time"
            defaultValue={time}
            onChange={(t) => setWhen((w) => ({ ...w, time: t }))}
          />
        </Field>
      </div>

      {askReason && (
        <Field
          label={
            rule?.moved
              ? 'Причина переноса'
              : rule?.window === 'past'
                ? 'Почему бронь задним числом'
                : 'Причина поздней брони'
          }
          required
          hint="Останется в истории брони. Рекламодатель её не видит."
          error={errors?.reason}
        >
          <Textarea name="reason" rows={2} maxLength={500} />
        </Field>
      )}
      <OverReason error={errors?.overReason} />

      {!isAdvertiser && (
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label="Статус" error={errors?.status}>
            <SelectField
              name="status"
              defaultValue={initial?.status ?? 'sent'}
              options={Object.entries(BOOKING_STATUS)
                // «Отправлен» — заявка, а заказ уже принят.
                .filter(([value]) => value !== 'sent' || !inOrder)
                .map(([value, s]) => ({ value, label: s.label }))}
            />
          </Field>
          <Field label="Менеджер" required error={errors?.managerId}>
            <SelectField
              name="managerId"
              placeholder="Выберите сотрудника"
              defaultValue={
                initial
                  ? (initial.managerId ?? '')
                  : managers.some((m) => m.id === currentUserId)
                    ? currentUserId
                    : ''
              }
              options={managerOptions}
            />
          </Field>
        </div>
      )}

      {inOrder ? (
        <OrderTerms initial={initial} errors={errors} />
      ) : (
        <>
          <Field
            label="Формат публикации"
            required
            // На телефоне название в поле обрезано, а отличается оно концом.
            hint={
              format && format.name.length > 34 ? (
                <span className="sm:hidden">{format.name}</span>
              ) : undefined
            }
            error={errors?.formatId}
          >
            <SelectField
              name="formatId"
              placeholder="Выберите формат"
              value={formatId}
              onChange={setFormatId}
              options={formats
                // Серию и формат из пакета одной бронью не продать. Отключённый
                // остаётся в списке у брони, которая на нём стоит.
                .filter(
                  (f) =>
                    (f.isActive && isSingleSlot(f)) ||
                    f.id === initial?.formatId,
                )
                .map((f) => ({ value: f.id, label: f.name, color: f.color }))}
            />
          </Field>

          {isAdvertiser ? (
            <Field label="Рекламодатель" error={errors?.advertiserId}>
              <p className="flex h-11 items-center rounded-md border border-line bg-paper/70 px-3.5 text-sm font-semibold text-ink">
                {advertisers[0]?.name ?? 'Бренд не привязан'}
              </p>
            </Field>
          ) : (
            <Field label="Рекламодатель" required error={errors?.advertiserId}>
              <SelectField
                name="advertiserId"
                placeholder="Выберите рекламодателя"
                value={advertiserId}
                onChange={pickAdvertiser}
                emptyText="Нет рекламодателей с договорами"
                options={withContracts.map((a) => ({
                  value: a.id,
                  label: a.name,
                }))}
              />
            </Field>
          )}

          <Field
            label="Договор"
            required
            hint={!advertiserId ? 'Сначала выберите рекламодателя.' : undefined}
            warning={contractWarning}
            error={errors?.contractId}
          >
            <SelectField
              name="contractId"
              placeholder="Выберите договор"
              value={contractId}
              onChange={pickContract}
              disabled={!advertiserId}
              emptyText="Договоров пока нет"
              options={brandContracts.map((c) => ({
                value: c.id,
                label: `№ ${c.number}`,
                hint: contractHint(c),
              }))}
            />
          </Field>

          {/* Что подтянулось из договора. */}
          {contract && (
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-lg border border-line bg-paper/70 px-4 py-3.5">
              <Info
                label="Номер договора"
                value={`№ ${contract.number}`}
                mono
              />
              <Info label="Скидка" value={formatPercent(contract.discount)} />
              {contract.agencyName && (
                <Info
                  label="Договор агентства"
                  value={contract.agencyName}
                  wide
                />
              )}
              <Info
                label="Срок договора"
                value={formatPeriod(contract.startDate, contract.endDate)}
                wide
              />
              <div className="col-span-2 min-w-0">
                <dt className="eyebrow text-ink-muted">Файл договора</dt>
                <dd className="mt-1">
                  {contract.file ? (
                    <FileLink file={contract.file} />
                  ) : (
                    <span className="text-sm text-ink-muted">Не приложен</span>
                  )}
                </dd>
              </div>
            </dl>
          )}

          <Field
            label="Рекламная кампания"
            required
            hint={
              contract?.campaignName
                ? `В договоре указана: ${contract.campaignName}`
                : 'Покажется в слоте после формата.'
            }
            error={errors?.campaignName}
          >
            <Input
              name="campaignName"
              value={campaignName}
              onChange={(e) => setCampaignName(e.target.value)}
            />
          </Field>

          {/* Сумма: admin вводит или берёт расчёт; рекламодателю — расчёт. */}
          {isAdvertiser ? (
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-lg border border-line bg-paper/70 px-4 py-3">
              <span>
                <span className="eyebrow block text-ink-muted">Сумма</span>
                <span className="text-xs text-ink-muted">
                  {request === null
                    ? 'Сумму назначит менеджер'
                    : base === null
                      ? 'Цена на эту дату не задана — сумма останется прежней'
                      : 'Цена на дату публикации за вычетом скидки по договору'}
                </span>
              </span>
              <span className="shrink-0 font-display text-lg font-bold text-ink tnum">
                {request === null ? 'Цена не задана' : formatSum(request)}
              </span>
            </div>
          ) : (
            <Field
              label="Сумма, сум"
              error={errors?.amount}
              warning={
                repriced && amountTouched && Number(amount) !== suggestion
                  ? `На ${formatDay(when.date)} действует другая цена — по расчёту ${formatSum(suggestion)}. Сумма брони сама не изменится.`
                  : undefined
              }
              hint={
                !format
                  ? 'Цена формата на дату публикации минус скидка по договору — подставится автоматически.'
                  : base === null
                    ? `Цена на ${formatDay(when.date)} не задана — ${Number(shownAmount) ? 'сумма останется такой' : 'впишите сумму'}.`
                    : `Цена на ${formatDay(when.date)}: ${formatSum(base)}${
                        Number(contract?.discount)
                          ? ` − ${formatPercent(contract?.discount)} = ${formatSum(suggestion)}`
                          : ''
                      }`
              }
            >
              <div className="flex gap-2">
                <MoneyInput
                  name="amount"
                  value={shownAmount}
                  placeholder={
                    format && base === null ? 'Цена не задана' : undefined
                  }
                  onChange={(plain) => {
                    setAmountTouched(true)
                    setAmount(plain)
                  }}
                />
                {amountTouched &&
                  suggestion !== null &&
                  (amount === '' || Number(amount) !== suggestion) && (
                    <button
                      type="button"
                      onClick={(e) => {
                        // Кнопка сейчас исчезнет — фокус уводим в поле суммы.
                        e.currentTarget.parentElement
                          ?.querySelector('input')
                          ?.focus()
                        setAmountTouched(false)
                        setAmount('')
                      }}
                      className="h-11 shrink-0 rounded-md border border-ink/20 px-3 text-[13px] font-semibold text-ink-soft transition-colors hover:border-ink hover:text-ink focus-ring"
                    >
                      По расчёту
                    </button>
                  )}
              </div>
            </Field>
          )}
        </>
      )}

      {!initial && (
        <Field
          group
          label={fileRequired ? 'Рекламный ролик' : 'Материал'}
          required={fileRequired}
          hint={
            fileRequired
              ? 'Для этого рекламодателя ролик обязателен.'
              : 'Креатив или ТЗ. Можно загрузить позже в карточке брони.'
          }
          error={errors?.file}
        >
          <FileDrop name="file" folder="bookings" />
        </Field>
      )}

      <Field label="Комментарий" error={errors?.comment}>
        <Textarea name="comment" rows={3} defaultValue={initial?.comment} />
      </Field>
    </>
  )
}

/** Условия публикации заказа — только для чтения: почему, сказано тут же. */
function OrderTerms({
  initial,
  errors,
}: {
  initial: BookingInitial
  errors: FormState['errors']
}) {
  const refused = ['formatId', 'advertiserId', 'contractId', 'campaignName']
    .concat('amount')
    .map((key) => errors?.[key])
    .find(Boolean)
  return (
    <div className="space-y-3 rounded-lg border border-line bg-paper/70 px-4 py-3.5">
      <p className="text-[13px] leading-relaxed text-ink-soft">
        Публикация из <b>заказа № {initial.orderNumber}</b>. Формат, клиент,
        договор и сумма здесь не меняются: из них сложилась цена позиции.
        Перенос на другую дату её тоже не пересчитывает.
      </p>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
        <Info label="Формат" value={initial.formatName ?? '—'} wide />
        <Info label="Рекламодатель" value={initial.advertiserName ?? '—'} />
        <Info
          label="Договор"
          value={initial.contractNumber ? `№ ${initial.contractNumber}` : '—'}
          mono
        />
        <Info label="Рекламная кампания" value={initial.campaignName || '—'} />
        <Info
          label="Сумма"
          value={
            isBundled({
              inPackage: !!initial.inPackage,
              amount: initial.amount,
            })
              ? 'в составе пакета'
              : formatSum(initial.amount)
          }
        />
      </dl>
      {refused && (
        <div data-invalid tabIndex={-1} className="outline-none">
          <FormError>{refused}</FormError>
        </div>
      )}
    </div>
  )
}

function Info({
  label,
  value,
  mono,
  wide,
}: {
  label: string
  value: string
  mono?: boolean
  wide?: boolean
}) {
  return (
    <div className={wide ? 'col-span-2' : undefined}>
      <dt className="eyebrow text-ink-muted">{label}</dt>
      <dd
        className={
          mono
            ? 'mt-1 font-mono text-[13px] font-semibold text-ink'
            : 'mt-1 text-sm font-semibold text-ink tnum'
        }
      >
        {value}
      </dd>
    </div>
  )
}
