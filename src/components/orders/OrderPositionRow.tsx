'use client'

import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { DatePicker } from '@/components/ui/DatePicker'
import { Field } from '@/components/ui/Field'
import { FileDrop } from '@/components/ui/FileDrop'
import { MoneyInput } from '@/components/ui/MoneyInput'
import { SelectField } from '@/components/ui/SelectField'
import { TimePicker } from '@/components/ui/TimePicker'
import { poolName } from '@/lib/banners'
import { cn } from '@/lib/cn'
import { formatDay, formatMoment } from '@/lib/dates'
import { bookingRule, deadlineAt } from '@/lib/deadline'
import { plannedAt } from '@/lib/facts'
import { formatPercent, solidSum, type FormState } from '@/lib/forms'
import {
  arrangeSlots,
  orderRefusal,
  poolsFor,
  pricedOn,
  publicationCount,
  publicationsOf,
  servicesOf,
  type ArrangeMode,
  type OrderCatalog,
  type OrderPool,
  type Quote,
  type ServiceInput,
  type Target,
} from '@/lib/orders'
import { unitCount } from '@/lib/packages'
import {
  bannerStock,
  findTarget,
  settle,
  shownServices,
  shownSlots,
  withQuantity,
  withStart,
  withTarget,
  type PositionState,
  type ServiceState,
  type SlotState,
} from './orderForm'

interface Props {
  index: number
  position: PositionState
  /** Все позиции формы: их баннеры делят одно место. */
  positions: PositionState[]
  quote: Quote | null
  /** У договора есть скидка — у пакета напомним, что она не действует. */
  hasDiscount: boolean
  catalog: OrderCatalog
  errors: FormState['errors']
  /** Сейчас по Ташкенту; null — на сервере. */
  now: Date | null
  fileRequired: boolean
  /** Сменился — ролики загружают заново. */
  brandId: string
  newKey: () => number
  onChange: (next: PositionState) => void
  /** Нет — позиция в форме одна, убирать нечего. */
  onRemove?: () => void
}

const caption = 'eyebrow text-ink-muted'

/** Позиция заказа: что, сколько, даты публикаций, сроки услуг и сумма. */
export function OrderPositionRow(props: Props) {
  return (
    <li
      data-row={props.position.row}
      className="space-y-4 rounded-lg border border-line bg-paper/70 p-3 sm:p-4"
    >
      <PositionProduct {...props} />
      <PositionSchedule {...props} />
    </li>
  )
}

/** Количество годное — состав можно развернуть в публикации. */
const canExpand = (target: Target | undefined, quantity: number) =>
  !!target &&
  Number.isInteger(quantity) &&
  orderRefusal(target, quantity)?.field !== 'quantity'

/** Что продаём и сколько. */
export function PositionProduct({
  index,
  position,
  catalog,
  errors,
  newKey,
  onChange,
  onRemove,
}: Pick<
  Props,
  | 'index'
  | 'position'
  | 'catalog'
  | 'errors'
  | 'newKey'
  | 'onChange'
  | 'onRemove'
>) {
  const { row } = position
  const target = findTarget(position.target, catalog)
  const refusal = target
    ? orderRefusal(target, Number(position.quantity))
    : null
  const errorOf = (field: string) => errors?.[`positions.${row}.${field}`]

  return (
    <div className="flex flex-wrap items-start gap-3">
      <Field
        label={`Позиция ${index + 1}`}
        required
        error={errorOf('target')}
        warning={refusal?.field === 'target' ? refusal.message : undefined}
        // На телефоне название в поле обрезано, а отличается оно концом.
        hint={
          target?.kind === 'format' && target.format.name.length > 34 ? (
            <span className="sm:hidden">{target.format.name}</span>
          ) : undefined
        }
        className="min-w-0 basis-full sm:flex-1 sm:basis-0"
      >
        <SelectField
          name={`target-${row}`}
          value={position.target}
          onChange={(value) =>
            onChange(withTarget(position, value, catalog, newKey))
          }
          options={targetOptions(catalog)}
          placeholder="Пакет, публикация или услуга"
          emptyText="В каталоге пока нет позиций"
        />
      </Field>
      {/* Из поля вышли — лишние даты больше не нужны. Ушли в другое
            окно — число могли не дописать, даты и ролики бережём. */}
      <div
        className="w-32 shrink-0"
        onBlur={() => {
          if (document.hasFocus()) onChange(settle(position, catalog))
        }}
      >
        <Field
          label="Количество"
          error={errorOf('quantity')}
          warning={
            refusal?.field === 'quantity' && position.quantity
              ? refusal.message
              : undefined
          }
          hint={
            target?.kind === 'format' && target.format.unit
              ? `Единица: ${target.format.unit}`
              : undefined
          }
        >
          <MoneyInput
            name={`quantity-${row}`}
            decimals={0}
            value={position.quantity}
            onChange={(value) =>
              onChange(withQuantity(position, value, catalog, newKey))
            }
          />
        </Field>
      </div>
      {onRemove && (
        <Button
          variant="ghost"
          size="icon"
          className="ml-auto mt-[23px] h-11 w-11 shrink-0"
          aria-label={`Убрать позицию ${index + 1}`}
          onClick={onRemove}
        >
          <Trash2 size={17} />
        </Button>
      )}
    </div>
  )
}

/** Когда выходит и сколько стоит: публикации, услуги и сумма позиции. */
export function PositionSchedule({
  position,
  positions,
  quote,
  hasDiscount,
  catalog,
  errors,
  now,
  fileRequired,
  brandId,
  onChange,
}: Omit<Props, 'index' | 'newKey' | 'onRemove'>) {
  const { row } = position
  const target = findTarget(position.target, catalog)
  const quantity = Number(position.quantity)
  const slots = shownSlots(position, catalog)
  // Состав — для названий и пометок; строки — по самим датам.
  const publications =
    target && canExpand(target, quantity)
      ? publicationsOf(target, quantity)
      : []
  const services = target ? servicesOf(target, Math.max(quantity || 1, 1)) : []

  const changeSlot = (key: number, patch: Partial<SlotState>) =>
    onChange({
      ...position,
      slots: position.slots.map((s) =>
        s.key === key ? { ...s, ...patch } : s,
      ),
    })

  const changeService = (
    key: number,
    next: (service: ServiceState) => ServiceState,
  ) =>
    onChange({
      ...position,
      services: position.services.map((s) => (s.key === key ? next(s) : s)),
    })

  return (
    <>
      {slots.length > 0 && (
        // Колонки — по ширине блока: на странице он уже, чем в панели.
        <div className="@container space-y-3">
          <p className={caption}>Публикации: {slots.length}</p>
          {target?.kind === 'format' && slots.length > 1 && (
            <Arrange
              row={row}
              count={slots.length}
              onArrange={(days) =>
                onChange({
                  ...position,
                  slots: slots.map((s, i) => ({ ...s, ...days[i] })),
                })
              }
            />
          )}
          <ul className="divide-y divide-line border-y border-line">
            {/* Лишние, пока вводят количество, прячем: у них свои ролики. */}
            {position.slots.map((slot, i) => (
              <Publication
                hidden={i >= slots.length}
                key={slot.key}
                index={i}
                slot={slot}
                name={
                  catalog.formats.find((f) => f.id === slot.formatId)?.name ??
                  ''
                }
                note={publications[i]?.note ?? ''}
                errors={errors}
                now={now}
                fileRequired={fileRequired}
                brandId={brandId}
                onChange={(patch) => changeSlot(slot.key, patch)}
              />
            ))}
          </ul>
        </div>
      )}

      {position.services.length > 0 && (
        <div className="@container space-y-3">
          <p className={caption}>Услуги</p>
          <ul className="divide-y divide-line border-y border-line">
            {shownServices(position, catalog).map((service, i) => {
              const line = services[i]
              if (line && service.banner) {
                return (
                  <Banner
                    key={service.key}
                    service={service}
                    name={line.format.name}
                    note={[
                      unitCount(line.quantity, line.format.unit),
                      line.note,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                    pools={poolsFor(line, catalog.pools)}
                    stock={bannerStock(service.key, positions, catalog)}
                    errors={errors}
                    now={now}
                    onChange={(next) => changeService(service.key, next)}
                  />
                )
              }
              return (
                <li
                  key={service.key}
                  className="grid gap-x-4 gap-y-2 py-3 @xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]"
                >
                  <LineName
                    name={line?.format.name ?? ''}
                    note={[
                      line && unitCount(line.quantity, line.format.unit),
                      line?.note,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  />
                  <Field
                    label="Срок"
                    required
                    error={errors?.[`services.${service.key}.due`]}
                  >
                    <DatePicker
                      name={`due-${service.key}`}
                      value={service.due}
                      placeholder="К какому дню"
                      onChange={(due) =>
                        changeService(service.key, (s) => ({ ...s, due }))
                      }
                    />
                  </Field>
                </li>
              )
            })}
          </ul>
        </div>
      )}

      {target && (
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <Field
            label="Своя сумма, сум"
            error={errors?.[`positions.${row}.amount`]}
            hint="Пусто — по расчёту."
            className="w-full sm:w-56"
          >
            <MoneyInput
              name={`amount-${row}`}
              value={position.amount}
              placeholder="По расчёту"
              onChange={(amount) => onChange({ ...position, amount })}
            />
          </Field>
          <Sum
            target={target}
            position={position}
            quote={quote}
            dates={slots.map((s) => s.date)}
            services={shownServices(position, catalog)}
            hasDiscount={hasDiscount}
          />
        </div>
      )}
    </>
  )
}

/** Сумма позиции и из чего она сложилась. */
function Sum({
  target,
  position,
  quote,
  dates,
  services,
  hasDiscount,
}: {
  target: Target
  position: PositionState
  quote: Quote | null
  dates: string[]
  services: ServiceInput[]
  hasDiscount: boolean
}) {
  const waiting = [...dates, ...services.map(pricedOn)].some((d) => !d)
  const unpriced = !!quote && quote.price === null
  const about =
    !quote || (unpriced && waiting)
      ? 'Сумма появится, когда назначите даты'
      : unpriced
        ? `На ${formatDay(quote.date)} цены в прайсе нет — впишите сумму`
        : [
            target.kind === 'format' && dates.length > 1 && !isSeries(target)
              ? `По ценам на дни публикаций: ${solidSum(quote.price ?? 0)}`
              : `Цена на ${formatDay(quote.date)}: ${solidSum(quote.price ?? 0)}`,
            quote.discount > 0 && `скидка ${formatPercent(quote.discount)}`,
            target.kind === 'package' &&
              hasDiscount &&
              'скидка договора не действует',
          ]
            .filter(Boolean)
            .join(' · ')
  return (
    <div className="min-w-0 flex-1 basis-56 sm:text-right">
      <p className={caption}>{position.amount ? 'Своя сумма' : 'Сумма'}</p>
      <p className="mt-1 font-display text-lg font-bold text-ink tnum">
        {quote && quote.amount !== null
          ? solidSum(quote.amount)
          : unpriced && !waiting
            ? 'Цена не задана'
            : '—'}
      </p>
      <p className="text-xs text-ink-muted">{about}</p>
    </div>
  )
}

const isSeries = (target: Target) =>
  target.kind === 'format' && target.format.slotsPerUnit > 1

function Publication({
  hidden,
  index,
  slot,
  name,
  note,
  errors,
  now,
  fileRequired,
  brandId,
  onChange,
}: {
  hidden: boolean
  index: number
  slot: SlotState
  name: string
  note: string
  errors: FormState['errors']
  now: Date | null
  fileRequired: boolean
  brandId: string
  onChange: (patch: Partial<SlotState>) => void
}) {
  const errorOf = (field: string) => errors?.[`slots.${slot.key}.${field}`]
  // Ролик могли сделать обязательным, пока форма открыта: поле, показанное по
  // ошибке, остаётся и после следующей — в нём уже загруженный файл.
  const [askedBrand, setAskedBrand] = useState<string | null>(null)
  if (errorOf('file') && askedBrand !== brandId) setAskedBrand(brandId)
  const window =
    now && slot.date
      ? bookingRule({ slot, previous: null, staff: true, now }).window
      : 'open'
  return (
    <li
      hidden={hidden}
      role="group"
      aria-label={`Публикация ${index + 1}: ${name}`}
      className="grid grid-cols-[minmax(0,5fr)_minmax(0,3fr)] gap-x-3 gap-y-2 py-3 @2xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)] @2xl:gap-x-4"
    >
      <LineName
        className="col-span-2 @2xl:col-span-1"
        name={`${index + 1}. ${name}`}
        note={note}
      />
      <Field
        label="Дата"
        required
        error={errorOf('date')}
        warning={
          window === 'past'
            ? 'Время уже прошло: бронь задним числом.'
            : window === 'late'
              ? `Дедлайн прошёл: ${formatMoment(deadlineAt(slot))}.`
              : undefined
        }
        hint={
          now &&
          slot.date &&
          slot.time &&
          `Дедлайн: ${formatMoment(deadlineAt(slot))}`
        }
      >
        <DatePicker
          name={`date-${slot.key}`}
          value={slot.date}
          onChange={(date) => onChange({ date })}
        />
      </Field>
      <Field label="Время" required error={errorOf('time')}>
        <TimePicker
          name={`time-${slot.key}`}
          value={slot.time}
          onChange={(time) => onChange({ time })}
        />
      </Field>
      {(fileRequired || askedBrand === brandId) && (
        <Field
          group
          label="Рекламный ролик"
          required
          error={errorOf('file')}
          className="col-span-full"
        >
          <FileDrop
            // Ролик загружали для прежнего рекламодателя — начинаем заново.
            key={brandId}
            name={`file-${slot.key}`}
            folder="bookings"
          />
        </Field>
      )}
    </li>
  )
}

/** Баннер: место, период показа и сколько на эти дни свободно. */
function Banner({
  service,
  name,
  note,
  pools,
  stock,
  errors,
  now,
  onChange,
}: {
  service: ServiceInput
  name: string
  note: string
  pools: OrderPool[]
  stock: ReturnType<typeof bannerStock>
  errors: FormState['errors']
  now: Date | null
  onChange: (next: (service: ServiceState) => ServiceState) => void
}) {
  const { key } = service
  const errorOf = (field: string) => errors?.[`services.${key}.${field}`]
  return (
    <li
      role="group"
      // Пометка — «Mobile» или «Desktop»: в пакете название у строк одно.
      aria-label={[`Баннер: ${name}`, note].filter(Boolean).join(', ')}
      className="grid gap-x-4 gap-y-2 py-3 sm:grid-cols-2"
    >
      <LineName className="col-span-full" name={name} note={note} />
      <Field
        label="Место"
        required
        error={errorOf('pool')}
        className="col-span-full"
      >
        <SelectField
          name={`pool-${key}`}
          value={service.poolId}
          onChange={(poolId) => onChange((s) => ({ ...s, poolId }))}
          options={pools.map((p) => ({ value: p.id, label: poolName(p) }))}
          placeholder="Где показывать"
          emptyText="Мест для этого баннера нет — их заводят в «Каталоге»"
        />
      </Field>
      <Field
        label="С"
        required
        error={errorOf('start')}
        warning={
          now && service.start && plannedAt(service.start, '23:59') < now
            ? 'День уже прошёл: показы за прошедшие дни тоже войдут в расчёт.'
            : undefined
        }
      >
        <DatePicker
          name={`start-${key}`}
          value={service.start}
          placeholder="Первый день"
          onChange={(start) => onChange((s) => withStart(s, start))}
        />
      </Field>
      <Field label="По" required error={errorOf('due')}>
        <DatePicker
          name={`due-${key}`}
          value={service.due}
          min={service.start || null}
          placeholder="Последний день"
          onChange={(due) => onChange((s) => ({ ...s, due }))}
        />
      </Field>
      {/* Стоит всегда: иначе чтение с экрана пропустит первое число. */}
      <p
        role="status"
        className={cn(
          'col-span-full text-xs',
          stock?.short ? 'text-warning' : 'text-ink-muted',
        )}
      >
        {stock?.text}
      </p>
    </li>
  )
}

function LineName({
  name,
  note,
  className,
}: {
  name: string
  note: string
  className?: string
}) {
  return (
    <div className={className}>
      <p className="break-words text-sm font-semibold text-ink">{name}</p>
      {note && <p className="text-xs text-ink-muted">{note}</p>}
    </div>
  )
}

/** Расставить выходы подряд, в одно время. */
function Arrange({
  row,
  count,
  onArrange,
}: {
  row: number
  count: number
  onArrange: (slots: { date: string; time: string }[]) => void
}) {
  const [start, setStart] = useState('')
  const [time, setTime] = useState('10:00')
  const [mode, setMode] = useState<ArrangeMode>('daily')
  return (
    <div className="grid grid-cols-[7rem_1fr] items-end gap-3 rounded-xl border border-dashed border-input p-3 @2xl:grid-cols-[1fr_7rem_1fr_auto]">
      <Field label="Первый выход" className="col-span-full @2xl:col-span-1">
        <DatePicker
          name={`arrange-date-${row}`}
          value={start}
          onChange={setStart}
        />
      </Field>
      <Field label="В одно время">
        <TimePicker
          name={`arrange-time-${row}`}
          value={time}
          onChange={setTime}
        />
      </Field>
      <Field label="Как часто">
        <SelectField
          name={`arrange-mode-${row}`}
          value={mode}
          onChange={(value) =>
            setMode(value === 'weekdays' ? 'weekdays' : 'daily')
          }
          options={[
            { value: 'daily', label: 'Каждый день' },
            { value: 'weekdays', label: 'По будням' },
          ]}
        />
      </Field>
      <Button
        variant="secondary"
        className="col-span-full @2xl:col-span-1"
        disabled={!start}
        onClick={() => onArrange(arrangeSlots(start, time, count, mode))}
      >
        Расставить
      </Button>
    </div>
  )
}

/** Пакеты, затем форматы и услуги — то, что продаётся само по себе. */
export const targetOptions = ({ formats, packages }: OrderCatalog) => [
  ...packages
    .filter((p) => p.isActive)
    .map((p) => ({
      value: `package:${p.id}`,
      label: `Пакет ${p.name}`,
      hint: `публикаций: ${publicationCount({ kind: 'package', pkg: p }, 1)}`,
    })),
  ...formats
    .filter((f) => f.isActive && !f.packageOnly)
    .map((f) => ({
      value: `format:${f.id}`,
      label: f.name,
      hint: [f.category, f.unit].filter(Boolean).join(' · '),
      color: f.color,
    })),
]
