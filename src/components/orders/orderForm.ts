import { plainNumber } from '@/components/ui/MoneyInput'
import {
  BANNER_UNIT,
  MAX_BANNER_DAYS,
  PERIOD_TOO_LONG,
  daysIn,
  freeOn,
  inMeasure,
  missingText,
  showsText,
} from '@/lib/banners'
import {
  MAX_PUBLICATIONS,
  bannersOf,
  fitSlots,
  poolsFor,
  pricedOn,
  publicationCount,
  publicationsOf,
  quote,
  servicesOf,
  type OrderCatalog,
  type Quote,
  type ServiceInput,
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

export interface ServiceState {
  key: number
  formatId: string
  /** Срок; у баннера — последний день показа. */
  due: string
  /** Баннер: первый день показа и место. */
  start: string
  poolId: string
}

export interface PositionState {
  row: number
  /** 'format:<id>' или 'package:<id>'; '' — ещё не выбрана. */
  target: string
  quantity: string
  /** Своя сумма; '' — по расчёту. */
  amount: string
  slots: SlotState[]
  services: ServiceState[]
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
 * Услуги, как их видно и как они уйдут на сервер. Баннер ли это, решает прайс:
 * он мог обновиться под открытой формой. Место, которого в нём больше нет,
 * выбирают заново.
 */
export function shownServices(
  position: PositionState,
  catalog: OrderCatalog,
): ServiceInput[] {
  const target = findTarget(position.target, catalog)
  const lines = target ? servicesOf(target, 1) : []
  return position.services.map(({ key, formatId, due, start, poolId }, i) => {
    const line = lines[i]
    const banner = line?.format.banner
    if (!banner)
      return { key, formatId, due, banner: '', start: '', poolId: '' }
    const offered = poolsFor(line, catalog.pools).some((p) => p.id === poolId)
    return {
      key,
      formatId,
      due,
      banner,
      start,
      poolId: offered ? poolId : '',
    }
  })
}

const plainServices = (position: PositionState, catalog: OrderCatalog) => {
  const shown = shownServices(position, catalog)
  return position.services.filter((_, i) => !shown[i].banner)
}

/** Первый день показа; последний, если стал раньше него, выбирают заново. */
export const withStart = (
  service: ServiceState,
  start: string,
): ServiceState => ({
  ...service,
  start,
  due: service.due && service.due < start ? '' : service.due,
})

function bannersIn(position: PositionState, catalog: OrderCatalog) {
  const target = findTarget(position.target, catalog)
  const quantity = Number(position.quantity)
  return target && Number.isInteger(quantity) && quantity >= 1
    ? bannersOf(
        target,
        quantity,
        shownServices(position, catalog),
        catalog.pools,
      )
    : []
}

/**
 * Сколько показов свободно на месте и в дни баннера `key` — с учётом остальных
 * баннеров этой же формы. null — место, дни или количество ещё не выбраны.
 */
export function bannerStock(
  key: number,
  positions: PositionState[],
  catalog: OrderCatalog,
): { text: string; short: boolean } | null {
  const all = positions.flatMap((p) => bannersIn(p, catalog))
  const own = all.find((b) => b.key === key)
  if (!own) return null
  const { pool, measure, startDate, endDate } = own
  if (daysIn(startDate, endDate) > MAX_BANNER_DAYS) {
    return { text: PERIOD_TOO_LONG, short: true }
  }
  const others = all.filter((b) => b !== own && b.pool.id === pool.id)
  const { free, missing } = freeOn(
    { capacity: pool.capacity, booked: [...pool.booked, ...others] },
    startDate,
    endDate,
  )
  if (missing.length) return { text: missingText(missing), short: true }
  const short = own.load > free
  const left = showsText(inMeasure(free, measure, pool.viewability), measure)
  return {
    text: `Свободно на эти дни: ${left}${short ? `, а нужно ${(own.units * BANNER_UNIT).toLocaleString('ru-RU')}` : ''}`,
    short,
  }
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

/**
 * Другая позиция прайса: количество, сумма и чужие даты сбрасываются. Место и
 * период баннера — всегда.
 */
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
      plainServices(position, catalog),
      target ? servicesOf(target, 1).map((s) => s.format.id) : [],
      (formatId) => ({
        key: newKey(),
        formatId,
        due: '',
        start: '',
        poolId: '',
      }),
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
    shownServices(position, catalog).map(pricedOn),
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
    services: shownServices(position, catalog),
  }
}
