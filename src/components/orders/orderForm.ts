import { plainNumber } from '@/components/ui/MoneyInput'
import {
  MAX_PUBLICATIONS,
  fitSlots,
  publicationCount,
  publicationsOf,
  quote,
  servicesOf,
  type OrderCatalog,
  type Quote,
  type Target,
} from '@/lib/orders'

/*
  Состояние позиции в форме заказа. Даты хранятся у самих публикаций, а не
  по номеру: при смене количества и пакета они остаются у своего формата.
*/

export interface SlotState {
  key: number
  formatId: string
  date: string
  time: string
}

export interface PositionState {
  row: number
  /** 'format:<id>' или 'package:<id>'; '' — ещё не выбрана. */
  target: string
  quantity: string
  /** Своя сумма; '' — по расчёту. */
  amount: string
  slots: SlotState[]
  services: { key: number; formatId: string; due: string }[]
}

/** «Оплатить до» из договора. Дата прошла — срок заказа задают сами. */
export const suggestedDue = (
  contract: { paymentDate: string | null } | undefined,
  today: string,
) => {
  const due = contract?.paymentDate ?? ''
  return due >= today ? due : ''
}

/** Срок после смены договора: подставленный меняется, вписанный остаётся. */
export const nextDue = (
  due: string,
  from: Parameters<typeof suggestedDue>[0],
  to: Parameters<typeof suggestedDue>[0],
  today: string,
) => (due === suggestedDue(from, today) ? suggestedDue(to, today) : due)

export const emptyPosition = (row: number): PositionState => ({
  row,
  target: '',
  quantity: '1',
  amount: '',
  slots: [],
  services: [],
})

export function findTarget(value: string, catalog: OrderCatalog) {
  const [kind, id] = value.split(':')
  if (kind === 'package') {
    const pkg = catalog.packages.find((p) => p.id === id)
    return pkg && ({ kind, pkg } satisfies Target)
  }
  const format = catalog.formats.find((f) => f.id === id)
  return format && ({ kind: 'format', format } satisfies Target)
}

/** Как `crypto.randomUUID`, но и без https: стенд открывают с телефона по IP. */
export const newRequestKey = () =>
  '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) =>
    (
      Number(c) ^
      (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (Number(c) / 4)))
    ).toString(16),
  )

/** Сколько выходов у позиции; null — количество ещё не дописали. */
function slotCount(position: PositionState, target: Target | undefined) {
  const quantity = Number(position.quantity)
  if (!target || !Number.isInteger(quantity) || quantity < 1) return null
  const count = publicationCount(target, quantity)
  return count > MAX_PUBLICATIONS ? null : count
}

/** Публикации, которые видно и которые уйдут на сервер. */
export function shownSlots(position: PositionState, catalog: OrderCatalog) {
  const count = slotCount(position, findTarget(position.target, catalog))
  return count === null ? position.slots : position.slots.slice(0, count)
}

/**
 * Новое количество. Лишние даты прячем, но не стираем, пока его вводят:
 * по пути от «12» к «30» поле проходит через «3».
 */
export function withQuantity(
  position: PositionState,
  quantity: string,
  catalog: OrderCatalog,
  newKey: () => number,
): PositionState {
  const next = { ...position, quantity }
  const target = findTarget(position.target, catalog)
  if (!target || slotCount(next, target) === null) return next
  const slots = fitSlots(
    position.slots,
    publicationsOf(target, Number(quantity)).map((p) => p.format.id),
    (formatId) => ({ key: newKey(), formatId, date: '', time: '10:00' }),
  )
  const kept = new Set(slots.map((s) => s.key))
  return {
    ...next,
    slots: [...slots, ...position.slots.filter((s) => !kept.has(s.key))],
  }
}

/** Количество введено — лишние даты уходят насовсем. */
export const settle = (
  position: PositionState,
  catalog: OrderCatalog,
): PositionState => ({ ...position, slots: shownSlots(position, catalog) })

/** Другая позиция прайса: количество, сумма и чужие даты сбрасываются. */
export function withTarget(
  position: PositionState,
  value: string,
  catalog: OrderCatalog,
  newKey: () => number,
): PositionState {
  if (value === position.target) return position
  const target = findTarget(value, catalog)
  const min = target?.kind === 'format' ? target.format.minQuantity : 1
  const next = withQuantity(
    { ...position, target: value, amount: '' },
    String(min),
    catalog,
    newKey,
  )
  return {
    ...settle(next, catalog),
    services: fitSlots(
      position.services,
      target ? servicesOf(target, 1).map((s) => s.format.id) : [],
      (formatId) => ({ key: newKey(), formatId, due: '' }),
    ),
  }
}

/**
 * Позиции заказа из принятого КП: состав и количество из него, суммы вписаны —
 * клиент согласился на них. Даты назначают в форме.
 */
export function offerPositions(
  rows: { kind: string; id: string; units: number; amount: number }[],
  catalog: OrderCatalog,
) {
  let key = rows.length
  const newKey = () => ++key
  const positions = rows.map((r, row) => {
    const chosen = withTarget(
      emptyPosition(row),
      `${r.kind}:${r.id}`,
      catalog,
      newKey,
    )
    return {
      ...withQuantity(chosen, String(r.units), catalog, newKey),
      amount: String(r.amount),
    }
  })
  return { positions, lastKey: key }
}

export function positionQuote(
  position: PositionState,
  catalog: OrderCatalog,
  discount: number,
): Quote | null {
  const target = findTarget(position.target, catalog)
  if (!target || slotCount(position, target) === null) return null
  // «,» без цифр — ещё не сумма.
  const manual = Number(plainNumber(position.amount) || NaN)
  return quote(
    target,
    Number(position.quantity),
    shownSlots(position, catalog).map((s) => s.date),
    position.services.map((s) => s.due),
    discount,
    Number.isFinite(manual) ? manual : null,
  )
}

/** Позиция, как её ждёт `readPositions`. */
export function toRequest(position: PositionState, catalog: OrderCatalog) {
  const [kind, id = ''] = position.target.split(':')
  return {
    row: position.row,
    kind,
    id,
    quantity: position.quantity,
    amount: position.amount,
    slots: shownSlots(position, catalog),
    services: position.services,
  }
}
