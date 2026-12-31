'use client'

import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import {
  emptyPosition,
  findTarget,
  newRequestKey,
  type PositionState,
} from '@/components/orders/orderForm'
import { targetOptions } from '@/components/orders/OrderPositionRow'
import { Button } from '@/components/ui/Button'
import { DatePicker } from '@/components/ui/DatePicker'
import { Field, Input, Textarea } from '@/components/ui/Field'
import { FormError } from '@/components/ui/FormError'
import { MoneyInput, plainNumber } from '@/components/ui/MoneyInput'
import { SelectField } from '@/components/ui/SelectField'
import type { OfferListRow } from '@/lib/data/offers'
import { readPercent, solidSum, type FormState } from '@/lib/forms'
import { NEW_CLIENT, offerQuote } from '@/lib/offers'
import {
  MAX_POSITIONS,
  orderRefusal,
  orderTotal,
  type OrderCatalog,
} from '@/lib/orders'
import { addDays, todayTashkent } from '@/lib/week'

/** Сколько дней предложение действует, если срок не меняли. */
const VALID_DAYS = 14

export interface OfferFieldsProps {
  catalog: OrderCatalog
  clients: { id: string; name: string; kind: string }[]
}

/** Поля КП: клиент, на какой день цены, позиции и срок. */
export function OfferFields({
  state: { errors },
  catalog,
  clients,
  base,
}: OfferFieldsProps & {
  state: FormState
  /** Прежняя версия: из неё подставляем всё. */
  base?: OfferListRow
}) {
  const [requestKey] = useState(newRequestKey)
  const [client, setClient] = useState(
    base ? (base.advertiserId ?? NEW_CLIENT) : '',
  )
  const [start, setStart] = useState(() => base?.start ?? todayTashkent())
  const [discount, setDiscount] = useState(
    base?.discount ? String(base.discount).replace('.', ',') : '',
  )
  const [positions, setPositions] = useState<PositionState[]>(() =>
    base
      ? base.rows.map((r, row) => ({
          ...emptyPosition(row),
          target: `${r.kind}:${r.id}`,
          quantity: String(r.units),
          amount: r.manual ? String(r.amount) : '',
        }))
      : [emptyPosition(0)],
  )
  const change = (row: number, patch: Partial<PositionState>) =>
    setPositions((all) =>
      all.map((p) => (p.row === row ? { ...p, ...patch } : p)),
    )

  const percent = readPercent(discount) || 0
  const quotes = positions.map((p) => {
    const target = findTarget(p.target, catalog)
    const quantity = Number(p.quantity)
    if (!target || !start || orderRefusal(target, quantity)) return null
    const manual = Number(plainNumber(p.amount) || NaN)
    return offerQuote(
      target,
      quantity,
      start,
      percent,
      Number.isFinite(manual) ? manual : null,
    )
  })
  const total = orderTotal(quotes)

  return (
    <>
      <input type="hidden" name="requestKey" value={requestKey} />
      <input type="hidden" name="replaces" value={base?.id ?? ''} />
      {/* Сервер считает сам и сверяет с тем, что видно. */}
      <input type="hidden" name="total" value={total} />
      <input
        type="hidden"
        name="positions"
        value={JSON.stringify(
          positions.map((p) => {
            const [kind, id = ''] = p.target.split(':')
            return {
              row: p.row,
              kind,
              id,
              quantity: p.quantity,
              amount: p.amount,
            }
          }),
        )}
      />
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Клиент" required error={errors?.advertiserId}>
          <SelectField
            name="advertiserId"
            placeholder="Выберите клиента"
            value={client}
            onChange={setClient}
            options={[
              { value: NEW_CLIENT, label: 'Новый клиент', hint: 'нет в базе' },
              ...clients.map((c) => ({
                value: c.id,
                label: c.name,
                hint: c.kind === 'agency' ? 'агентство' : undefined,
              })),
            ]}
          />
        </Field>
        {client === NEW_CLIENT && (
          <Field label="Название клиента" required error={errors?.clientName}>
            <Input
              name="clientName"
              maxLength={200}
              defaultValue={base && !base.advertiserId ? base.client : ''}
            />
          </Field>
        )}
        <Field label="Рекламная кампания">
          <Input
            name="campaignName"
            maxLength={300}
            defaultValue={base?.campaign}
          />
        </Field>
        <Field
          label="Начало размещения"
          required
          error={errors?.start}
          hint="Цены возьмём из прайса на этот день."
        >
          <DatePicker
            name="start"
            value={start}
            onChange={setStart}
            invalid={!!errors?.start}
          />
        </Field>
        <Field
          label="Действует до"
          required
          error={errors?.validUntil}
          hint="Включительно. Позже принять КП нельзя."
        >
          <DatePicker
            name="validUntil"
            defaultValue={addDays(todayTashkent(), VALID_DAYS)}
            invalid={!!errors?.validUntil}
          />
        </Field>
        <Field
          label="Скидка, %"
          error={errors?.discount}
          hint="На отдельные позиции, на пакеты не действует."
        >
          <Input
            name="discount"
            inputMode="decimal"
            maxLength={6}
            value={discount}
            onChange={(e) => setDiscount(e.target.value)}
          />
        </Field>
      </div>

      <ul className="space-y-3">
        {positions.map((p, index) => {
          const target = findTarget(p.target, catalog)
          const refusal = target && orderRefusal(target, Number(p.quantity))
          const errorOf = (field: string) =>
            errors?.[`positions.${p.row}.${field}`]
          const amount = quotes[index]?.amount
          return (
            <li
              key={p.row}
              className="grid gap-3 rounded-lg border border-line bg-paper/70 p-3 sm:grid-cols-[1fr_8rem_11rem_auto] sm:p-4"
            >
              <Field
                label={`Позиция ${index + 1}`}
                required
                error={errorOf('target')}
                warning={
                  refusal?.field === 'target' ? refusal.message : undefined
                }
              >
                <SelectField
                  name={`target-${p.row}`}
                  value={p.target}
                  onChange={(value) => {
                    const next = findTarget(value, catalog)
                    change(p.row, {
                      target: value,
                      amount: '',
                      quantity: String(
                        next?.kind === 'format' ? next.format.minQuantity : 1,
                      ),
                    })
                  }}
                  options={targetOptions(catalog)}
                  placeholder="Пакет, публикация или услуга"
                  emptyText="В справочнике пока нет позиций"
                />
              </Field>
              <Field
                label="Количество"
                error={errorOf('quantity')}
                warning={
                  refusal?.field === 'quantity' ? refusal.message : undefined
                }
                hint={
                  target?.kind === 'format' && target.format.unit
                    ? `Единица: ${target.format.unit}`
                    : undefined
                }
              >
                <MoneyInput
                  name={`quantity-${p.row}`}
                  decimals={0}
                  value={p.quantity}
                  onChange={(quantity) => change(p.row, { quantity })}
                />
              </Field>
              <Field
                label="Своя сумма"
                error={errorOf('amount')}
                hint={
                  amount != null
                    ? solidSum(amount)
                    : target && !refusal
                      ? 'Цены нет — впишите сумму'
                      : undefined
                }
              >
                <MoneyInput
                  name={`amount-${p.row}`}
                  value={p.amount}
                  onChange={(value) => change(p.row, { amount: value })}
                />
              </Field>
              {positions.length > 1 && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-11 w-11 sm:mt-[23px]"
                  aria-label={`Убрать позицию ${index + 1}`}
                  onClick={(e) => {
                    // Кнопка исчезнет — фокус в поле соседней позиции.
                    const row = e.currentTarget.closest('li')
                    const near =
                      row?.nextElementSibling ?? row?.previousElementSibling
                    near?.querySelector<HTMLElement>('button')?.focus()
                    setPositions(positions.filter((x) => x.row !== p.row))
                  }}
                >
                  <Trash2 size={17} />
                </Button>
              )}
            </li>
          )
        })}
      </ul>
      {errors?.positions && <FormError>{errors.positions}</FormError>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {positions.length < MAX_POSITIONS && (
          <Button
            variant="secondary"
            size="sm"
            onClick={() =>
              setPositions([
                ...positions,
                emptyPosition(Math.max(...positions.map((p) => p.row)) + 1),
              ])
            }
          >
            <Plus size={15} />
            Добавить позицию
          </Button>
        )}
        <p className="font-display text-lg font-bold text-ink tnum">
          Итого: {total ? solidSum(total) : '—'}
        </p>
      </div>
      <Field label="Условия и примечание">
        <Textarea
          name="note"
          rows={3}
          maxLength={2000}
          defaultValue={base?.note}
        />
      </Field>
    </>
  )
}
