import type {
  AdvertiserChoice,
  ContractChoice,
} from '@/components/calendar/BookingFields'
import { plainNumber } from '@/components/ui/MoneyInput'
import { contractsFor } from '@/lib/agencies'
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
  isTime,
  orderRefusal,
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
import type { OfferToOrder } from '@/lib/data/offers'
import { toCents } from '@/lib/pricing'
import { isIsoDate } from '@/lib/week'
import type { CheckState } from './slotWatch'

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

/* ---------------------------- страница заказа ---------------------------- */

/**
 * Кого можно выбрать в заказе: без договора его не оформить, отключённым не
 * продаём, а агентство — сторона договора, не бренд.
 */
export const orderBrands = <A extends AdvertiserChoice>(
  advertisers: A[],
  contracts: ContractChoice[],
) =>
  advertisers.filter(
    (a) =>
      a.kind === 'brand' &&
      a.status === 'active' &&
      contractsFor(a.id, contracts).length > 0,
  )

/** Почему клиента из ссылки не подставить; null — можно. */
function clientRefusal(
  id: string,
  advertisers: AdvertiserChoice[],
  contracts: ContractChoice[],
) {
  const found = advertisers.find((a) => a.id === id)
  if (!found) {
    return 'Клиент из ссылки не найден среди тех, кого вы ведёте. Выберите рекламодателя.'
  }
  if (found.kind === 'agency') {
    return `«${found.name}» — агентство. Выберите бренд, который оно ведёт, и его договор.`
  }
  if (found.status !== 'active') {
    return `«${found.name}» отключён: новых заказов не оформить.`
  }
  return contractsFor(id, contracts).length
    ? null
    : `У «${found.name}» нет договора — сначала заведите его.`
}

/** Почему продукт из ссылки не подставить; null — можно. */
function productRefusal(value: string, catalog: OrderCatalog) {
  const target = findTarget(value, catalog)
  const id = target?.kind === 'package' ? target.pkg.id : target?.format.id
  if (!target || value !== `${target.kind}:${id}`) {
    return 'Продукт из ссылки не найден в каталоге. Выберите его из списка.'
  }
  const min = target.kind === 'format' ? target.format.minQuantity : 1
  const refusal = orderRefusal(target, min)
  const name = target.kind === 'package' ? target.pkg.name : target.format.name
  return refusal ? `«${name}» заказать нельзя: ${refusal.message}.` : null
}

/** Почему дату из ссылки не подставить; null — можно. */
function dateRefusal(
  date: string,
  time: string,
  offer: boolean,
  position: PositionState,
) {
  if (offer) {
    return 'Дата из ссылки не подставлена: публикациям из КП даты назначают ниже.'
  }
  if (!isIsoDate(date) || (time && !isTime(time))) {
    return 'Дата или время из ссылки не подошли. Назначьте их ниже.'
  }
  if (!position.target) {
    return 'Дата из ссылки не подставлена: сначала выберите продукт.'
  }
  return position.slots.length
    ? null
    : 'Дата из ссылки не подставлена: у этого продукта нет времени выхода.'
}

/**
 * С чего начинается форма: пусто, клиент и продукт из ссылки или принятое КП.
 * КП важнее: состав и суммы клиент согласовал. Что не подошло, остаётся пустым,
 * а причина — в `notices`.
 */
export function orderStart({
  client,
  product,
  date = '',
  time = '',
  offer,
  catalog,
  advertisers,
  contracts,
}: {
  client: string
  /** 'format:<id>' или 'package:<id>'. */
  product: string
  /** Когда выходит первая публикация продукта: '' — назначат в форме. */
  date?: string
  time?: string
  offer: OfferToOrder | null
  catalog: OrderCatalog
  advertisers: AdvertiserChoice[]
  contracts: ContractChoice[]
}) {
  const notices: string[] = []
  let advertiserId = ''
  if (offer) {
    // Агентство, новый клиент и бренд без договора: выберут в форме.
    const id = offer.advertiserId ?? ''
    if (id && !clientRefusal(id, advertisers, contracts)) advertiserId = id
  } else if (client) {
    const refusal = clientRefusal(client, advertisers, contracts)
    if (refusal) notices.push(refusal)
    else advertiserId = client
  }
  const own = advertiserId ? contractsFor(advertiserId, contracts) : []

  let start = { positions: [emptyPosition(0)], lastKey: 0 }
  if (offer) start = offerPositions(offer.rows, catalog)
  else if (product) {
    const refusal = productRefusal(product, catalog)
    if (refusal) notices.push(refusal)
    else {
      let lastKey = 0
      const position = withTarget(
        emptyPosition(0),
        product,
        catalog,
        () => ++lastKey,
      )
      start = { positions: [position], lastKey }
    }
  }
  if (date || time) {
    const refusal = dateRefusal(date, time, !!offer, start.positions[0])
    if (refusal) notices.push(refusal)
    else {
      const [first, ...rest] = start.positions[0].slots
      start.positions[0].slots = [
        { ...first, date, time: time || first.time },
        ...rest,
      ]
    }
  }
  return {
    advertiserId,
    // Единственный договор выбираем сами, из нескольких — человек.
    contract: own.length === 1 ? own[0] : undefined,
    ...start,
    notices,
  }
}

/**
 * Из чего сложилось «К оплате»: прайс − скидка + своя цена = итог. Позиции без
 * суммы в расчёт не входят, их число — в `uncounted`.
 */
export function orderMoney(quotes: (Quote | null)[]) {
  const counted = quotes.flatMap((q) =>
    q && q.amount !== null ? [{ ...q, amount: q.amount }] : [],
  )
  const sum = (of: (q: (typeof counted)[number]) => number) =>
    toCents(counted.reduce((n, q) => n + of(q), 0))
  const extra = (q: (typeof counted)[number]) => q.amount - (q.price ?? 0)
  return {
    /** null — цены нет ни у одной позиции. */
    price: counted.some((q) => q.price !== null)
      ? sum((q) => q.price ?? 0)
      : null,
    /** Скидка договора суммой. */
    discount: sum((q) => (q.discount > 0 ? -extra(q) : 0)),
    /** Насколько вписанные суммы отличаются от прайса. */
    manual: sum((q) => (q.discount > 0 ? 0 : extra(q))),
    total: sum((q) => q.amount),
    counted: counted.length,
    uncounted: quotes.length - counted.length,
  }
}

const placed = (s: { date: string; time: string }) => !!(s.date && s.time)

/**
 * Что спросить о занятости: позиции, где уже назначено хоть одно место. Сумма
 * на занятость не влияет — без неё её правка не вызывает новую проверку.
 */
export function placesToCheck(
  positions: PositionState[],
  catalog: OrderCatalog,
) {
  const chosen = positions.filter(
    (p) =>
      findTarget(p.target, catalog) &&
      (shownSlots(p, catalog).some(placed) || bannersIn(p, catalog).length),
  )
  return chosen.length
    ? JSON.stringify(
        chosen.map((p) => toRequest({ ...p, amount: '' }, catalog)),
      )
    : ''
}

/** Сколько дат, сроков и мест ещё не назначено. */
export const waitingCount = (
  positions: PositionState[],
  catalog: OrderCatalog,
) =>
  positions.reduce(
    (n, p) =>
      n +
      shownSlots(p, catalog).filter((s) => !placed(s)).length +
      shownServices(p, catalog).filter(
        (s) => !s.due || (s.banner && (!s.start || !s.poolId)),
      ).length,
    0,
  )

/** Что ушло на сервер: позиции и поля шапки, чтобы видеть, что поправили. */
export interface SentOrder {
  positions: PositionState[]
  fields: Record<string, string>
}

/**
 * Ошибки у полей: последний ответ на отправку и живая проверка мест. Ответ
 * стареет: поле, которое с тех пор поправили, он уже не описывает, а о местах,
 * которые проверка успела посмотреть, точнее знает она.
 */
export function fieldErrors(
  errors: Record<string, string> | undefined,
  sent: SentOrder | undefined,
  form: SentOrder,
  check: CheckState,
): Record<string, string> {
  const lines = (list: PositionState[]) =>
    new Map<string, { set: boolean; as: SlotState | ServiceState }>(
      list.flatMap((p) => [
        ...p.slots.map(
          (s) => [`slots.${s.key}`, { set: placed(s), as: s }] as const,
        ),
        ...p.services.map(
          (s) =>
            [
              `services.${s.key}`,
              { set: !!(s.poolId && s.start && s.due), as: s },
            ] as const,
        ),
      ]),
    )
  // Поля шапки и позиции: своё у каждого.
  const values = (order: SentOrder | undefined): Record<string, string> => ({
    ...order?.fields,
    ...Object.fromEntries(
      (order?.positions ?? []).flatMap((p) =>
        (['target', 'quantity', 'amount'] as const).map((field) => [
          `positions.${p.row}.${field}`,
          p[field],
        ]),
      ),
    ),
  })
  const [was, is] = [values(sent), values(form)]
  const before = lines(sent?.positions ?? [])
  const now = lines(form.positions)
  const live = check.status === 'done'
  const actual = Object.entries(errors ?? {}).filter(([key]) => {
    const [, line, field] = /^((?:slots|services)\.\d+)\.(\w+)$/.exec(key) ?? []
    // Ролик грузят отдельно: дата его ошибку не снимает.
    if (field === 'file') return true
    if (!line) return was[key] === is[key]
    const row = now.get(line)
    if (!row) return false
    const same = JSON.stringify(row.as) === JSON.stringify(before.get(line)?.as)
    const place = field === 'date' || field === 'time' || field === 'pool'
    return same && !(live && place && row.set)
  })
  return { ...(live ? check.blocked : {}), ...Object.fromEntries(actual) }
}

/** Предупреждение проверки с местом в форме: «Позиция 2, публикация 3». */
export function checkAlerts(
  found: Record<string, string>,
  positions: PositionState[],
): string[] {
  const where = (key: string) => {
    const [kind, id] = key.split('.')
    for (const [i, p] of positions.entries()) {
      const slot = p.slots.findIndex((s) => String(s.key) === id)
      if (kind === 'slots' && slot >= 0) {
        return `Позиция ${i + 1}, публикация ${slot + 1}. `
      }
      if (
        (kind === 'positions' && String(p.row) === id) ||
        (kind === 'services' && p.services.some((s) => String(s.key) === id))
      ) {
        return `Позиция ${i + 1}. `
      }
    }
    return ''
  }
  return Object.entries(found).map(([key, text]) => where(key) + text)
}
