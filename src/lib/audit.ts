import { ADVERTISER_STATUS } from './advertisers'
import { BOOKING_STATUS } from './bookings'
import { CONTRACT_STATUS } from './contracts'
import { formatDay, formatMoment } from './dates'
import { formatSum } from './forms'
import { isUuid } from './packages'
import { ROLE_INFO } from './roles'
import { isIsoDate } from './week'

/*
  Журнал изменений: строки базы → события словами. Строку пишет триггер, одно
  действие — это все строки одной транзакции.
*/

/** Разделы журнала и таблицы, правки которых в них попадают. */
export const AUDIT_SECTIONS = {
  orders: {
    label: 'Заказы и брони',
    entities: [
      'orders',
      'order_items',
      'order_services',
      'bookings',
      'booking_events',
    ],
  },
  payments: {
    label: 'Оплаты',
    entities: ['payments', 'payment_allocations'],
  },
  contracts: { label: 'Договоры', entities: ['contracts'] },
  prices: { label: 'Цены', entities: ['prices', 'placement_formats'] },
  access: {
    label: 'Права и доступ',
    entities: ['users', 'advertisers', 'agency_brands'],
  },
} as const

export type AuditSection = keyof typeof AUDIT_SECTIONS
export type AuditEntity =
  (typeof AUDIT_SECTIONS)[AuditSection]['entities'][number]
export type AuditAction = 'insert' | 'update' | 'delete'

/** Поля строки базы: имена колонок и значения, как их отдаёт `to_jsonb`. */
export type AuditValues = Record<string, string | number | boolean | null>

export const isAuditSection = (value: string): value is AuditSection =>
  Object.hasOwn(AUDIT_SECTIONS, value)

/** Отбор «Вне кабинета»: у таких правок нет автора. */
export const NO_ACTOR = 'none'

/** Отбор журнала; пустая строка — не выбрано. */
export interface AuditFilters {
  section: AuditSection | ''
  /** id сотрудника или `NO_ACTOR`. */
  actor: string
  from: string
  to: string
  q: string
}

const QUERY_MAX = 100

/** Адрес страницы → отбор: чужое и битое — как не выбранное. */
export function auditFilters(
  sp: Record<string, string | string[] | undefined>,
): AuditFilters & { page: number } {
  const one = (key: string) => {
    const value = sp[key]
    return (Array.isArray(value) ? value[0] : value) ?? ''
  }
  const day = (key: string) => (isIsoDate(one(key)) ? one(key) : '')
  const [section, actor, page] = [
    one('section'),
    one('actor'),
    Number(one('page')),
  ]
  return {
    section: isAuditSection(section) ? section : '',
    actor: actor === NO_ACTOR || isUuid(actor) ? actor : '',
    from: day('from'),
    to: day('to'),
    // Нулевой символ база в запросе не принимает.
    q: one('q').replaceAll('\0', '').trim().slice(0, QUERY_MAX),
    page: Number.isSafeInteger(page) && page > 0 ? page : 1,
  }
}

/** Отбор → строка адреса. Без `page` — первая страница. */
export function auditSearch(filters: AuditFilters, page = 1) {
  const { section, actor, from, to, q } = filters
  const params = new URLSearchParams()
  const chosen = {
    section,
    actor,
    from,
    to,
    q: q.trim().slice(0, QUERY_MAX),
    page: page > 1 ? String(page) : '',
  }
  for (const [key, value] of Object.entries(chosen)) {
    if (value) params.set(key, value)
  }
  return params.toString()
}

export interface AuditRow {
  tx: number
  at: Date
  actor: string
  entity: AuditEntity
  rowId: string
  action: AuditAction
  context: AuditValues
  before: AuditValues
  after: AuditValues
}

/** Как называются записи, на которые строки журнала ссылаются по id. */
export interface AuditNames {
  names: Map<string, string>
  /** Позиция заказа → «Заказ № 12». */
  orderOf: Map<string, string>
}

export interface AuditChange {
  label: string
  /** null — показывать нечего: запись новая или значения в журнале нет. */
  from: string | null
  to: string | null
}

export interface AuditLine {
  text: string
  changes: AuditChange[]
}

export interface AuditEvent extends AuditLine {
  id: string
  at: string
  /** Пусто — правка мимо кабинета. */
  actor: string
  section: AuditSection
  /** Перенос и превышение с причиной: видны сразу. */
  notes: AuditLine[]
  /** Остальное, что изменилось тем же действием. */
  lines: AuditLine[]
}

/* ----------------------------------- поля ---------------------------------- */

type Value = string | number | boolean
type Show = (value: Value, names: AuditNames) => string

const plain: Show = (v) => String(v)
const money: Show = (v) => formatSum(Number(v))
const percent: Show = (v) => `${Number(v).toLocaleString('ru-RU')}%`
const count: Show = (v) => Number(v).toLocaleString('ru-RU')
const day: Show = (v) => formatDay(String(v))
const moment: Show = (v) => formatMoment(String(v))
const yes: Show = (v) => (v ? 'да' : 'нет')
/** Запись по id; не нашлась — так и пишем, а не показываем uuid. */
const ref: Show = (v, { names }) => names.get(String(v)) ?? 'запись удалена'
const one =
  (labels: Record<string, { label: string }>): Show =>
  (v) =>
    Object.hasOwn(labels, String(v)) ? labels[String(v)].label : String(v)

interface FieldInfo {
  label: string
  show?: Show
  /** Уже есть в названии записи: у новой и удалённой не повторяем. */
  named?: boolean
  /** Важно и у второстепенных строк события: сумма, причина. */
  key?: boolean
  /** В журнале только отметка о смене: пароль, телефон, файл. */
  mark?: boolean
}

const AUTHOR: FieldInfo = { label: 'Кто внёс' }
const CLIENT: FieldInfo = { label: 'Клиент', show: ref }
const CONTRACT: FieldInfo = { label: 'Договор', show: ref }
const MANAGER: FieldInfo = { label: 'Менеджер', show: ref }
const AMOUNT: FieldInfo = { label: 'Сумма', show: money, key: true }
const CAMPAIGN: FieldInfo = { label: 'Кампания' }
const COMMENT: FieldInfo = { label: 'Комментарий' }
const QUANTITY: FieldInfo = { label: 'Количество', show: count }

/** Подписи колонок. Колонка без подписи — та, что триггер в журнал не пишет. */
export const AUDIT_FIELDS: Record<AuditEntity, Record<string, FieldInfo>> = {
  prices: {
    price: { label: 'Цена', show: money, key: true },
    valid_from: { label: 'Действует с', show: day, key: true },
    format_id: { label: 'Формат', show: ref, named: true },
    package_id: { label: 'Пакет', show: ref, named: true },
    created_by: AUTHOR,
  },
  placement_formats: {
    price_per_impression: { label: 'Цена показа', show: money, key: true },
    impressions: { label: 'Показы', show: count, key: true },
  },
  contracts: {
    number: { label: 'Номер', named: true },
    advertiser_id: CLIENT,
    campaign_name: CAMPAIGN,
    legal_name: { label: 'Юр. лицо' },
    start_date: { label: 'Начало', show: day },
    end_date: { label: 'Окончание', show: day },
    payment_date: { label: 'Срок оплаты', show: day },
    status: { label: 'Статус', show: one(CONTRACT_STATUS) },
    discount: { label: 'Скидка', show: percent },
    prepay_percent: { label: 'Предоплата', show: percent },
    file: { label: 'Скан договора заменён или убран', mark: true },
  },
  orders: {
    number: { label: 'Номер', named: true },
    advertiser_id: CLIENT,
    contract_id: CONTRACT,
    campaign_name: CAMPAIGN,
    manager_id: MANAGER,
    comment: COMMENT,
    payment_due: { label: 'Оплатить до', show: day },
    offer_id: { label: 'Из КП', show: ref },
    created_by: AUTHOR,
  },
  order_items: {
    order_id: { label: 'Заказ', show: ref, named: true },
    name: { label: 'Название', named: true },
    format_id: { label: 'Формат', show: ref, named: true },
    package_id: { label: 'Пакет', show: ref, named: true },
    quantity: QUANTITY,
    unit: { label: 'Единица' },
    price: { label: 'По прайсу', show: money },
    discount: { label: 'Скидка', show: percent },
    amount: AMOUNT,
  },
  order_services: {
    order_item_id: { label: 'Позиция', show: ref, named: true },
    format_id: { label: 'Услуга', show: ref, named: true },
    name: { label: 'Название', named: true },
    unit: { label: 'Единица' },
    quantity: QUANTITY,
    note: { label: 'Пометка' },
    start_date: { label: 'Начало показа', show: day },
    due_date: { label: 'Срок', show: day },
    done_at: { label: 'Выполнена', show: moment },
    done_by: { label: 'Отметил' },
  },
  bookings: {
    date: { label: 'Дата', show: day, named: true },
    time: { label: 'Время', named: true },
    format_id: { label: 'Формат', show: ref, named: true },
    channel: { label: 'Канал', named: true },
    manager_id: MANAGER,
    status: { label: 'Статус', show: one(BOOKING_STATUS) },
    amount: AMOUNT,
    advertiser_id: CLIENT,
    contract_id: CONTRACT,
    order_item_id: { label: 'Позиция заказа', show: ref, named: true },
    campaign_name: CAMPAIGN,
    comment: COMMENT,
    created_by: AUTHOR,
  },
  booking_events: {
    booking_id: { label: 'Бронь', show: ref, named: true },
    kind: { label: 'Вид', named: true },
    from_date: { label: 'С даты', show: day, named: true },
    from_time: { label: 'Со времени', named: true },
    to_date: { label: 'На дату', show: day, named: true },
    to_time: { label: 'На время', named: true },
    late: { label: 'После дедлайна', show: yes, named: true },
    lead_minutes: { label: 'Дедлайн, минут', show: count, named: true },
    reason: { label: 'Причина', key: true },
    note: { label: 'Что превышено', key: true },
    created_by: AUTHOR,
  },
  payments: {
    contract_id: CONTRACT,
    amount: { ...AMOUNT, named: true },
    paid_at: { label: 'Дата оплаты', show: moment },
    comment: COMMENT,
    created_by: AUTHOR,
  },
  payment_allocations: {
    payment_id: { label: 'Поступление', show: ref },
    booking_id: { label: 'За публикацию', show: ref, key: true },
    order_item_id: { label: 'За позицию', show: ref, key: true },
    amount: { ...AMOUNT, named: true },
    created_by: AUTHOR,
  },
  users: {
    login: { label: 'Логин', named: true },
    name: { label: 'Имя' },
    role: { label: 'Роль', show: one(ROLE_INFO) },
    advertiser_id: CLIENT,
    is_active: { label: 'Вход разрешён', show: yes },
    hash: { label: 'Пароль изменён', mark: true },
    email: { label: 'Почта изменена', mark: true },
    phone: { label: 'Телефон изменён', mark: true },
  },
  advertisers: {
    manager_id: { label: 'Ответственный', show: ref },
    status: { label: 'Статус', show: one(ADVERTISER_STATUS) },
  },
  agency_brands: {
    agency_id: { label: 'Агентство', show: ref, named: true },
    brand_id: { label: 'Бренд', show: ref, named: true },
    start_date: { label: 'С', show: day },
    end_date: { label: 'По', show: day },
    created_by: AUTHOR,
  },
}

/* ---------------------------------- записи --------------------------------- */

/** Что стало с записью: добавили, изменили, удалили. */
const VERBS: Record<AuditEntity, Record<AuditAction, string>> = {
  prices: { insert: 'назначена', update: 'изменена', delete: 'удалена' },
  placement_formats: {
    insert: 'назначена',
    update: 'изменена',
    delete: 'удалена',
  },
  contracts: { insert: 'добавлен', update: 'изменён', delete: 'удалён' },
  orders: { insert: 'оформлен', update: 'изменён', delete: 'отменён' },
  order_items: { insert: 'добавлена', update: 'изменена', delete: 'снята' },
  order_services: { insert: 'добавлена', update: 'изменена', delete: 'снята' },
  bookings: { insert: 'создана', update: 'изменена', delete: 'снята' },
  booking_events: { insert: '', update: 'изменено', delete: '' },
  payments: { insert: 'внесено', update: 'изменено', delete: 'удалено' },
  payment_allocations: { insert: 'внесён', update: 'изменён', delete: 'снят' },
  users: { insert: 'создана', update: 'изменена', delete: 'удалена' },
  advertisers: { insert: 'добавлен', update: 'изменён', delete: 'удалён' },
  agency_brands: { insert: 'добавлена', update: 'изменена', delete: 'удалена' },
}

const EVENT_KIND: Record<string, string> = {
  late: 'Бронь после дедлайна',
  moved: 'Перенос',
  over: 'Превышение правил канала',
}

/** По какой записи называем событие: заказ важнее его публикаций. */
const MAIN: AuditEntity[] = [
  'orders',
  'order_items',
  'bookings',
  'payments',
  'order_services',
  'contracts',
  'users',
  'advertisers',
  'agency_brands',
  'prices',
  'placement_formats',
  'payment_allocations',
  'booking_events',
]

export const bookingName = (date: unknown, time: unknown, format = '') =>
  [`${formatDay(String(date))} ${time}`, format].filter(Boolean).join(', ')

/** Название записи; `inOrder` — вместе с заказом, когда о нём ещё не сказано. */
function nameOf(row: AuditRow, known: AuditNames, inOrder: boolean) {
  const { context: c } = row
  const id = (key: string) => known.names.get(String(c[key])) ?? ''
  const order = (value: string | undefined) =>
    inOrder && value ? `${value}: ` : ''
  const ofItem = known.orderOf.get(String(c.order_item_id))
  switch (row.entity) {
    case 'orders':
      return `Заказ № ${c.number}`
    case 'order_items':
      return `${order(id('order_id'))}позиция «${c.name}»`
    case 'order_services':
      return `${order(ofItem)}услуга «${c.name}»`
    case 'bookings':
      return `${order(ofItem)}${ofItem ? 'публикация' : 'бронь'} ${bookingName(c.date, c.time, id('format_id'))}`
    case 'booking_events':
      return Object.hasOwn(EVENT_KIND, String(c.kind))
        ? EVENT_KIND[String(c.kind)]
        : String(c.kind)
    case 'payments':
      return `Поступление ${money(c.amount ?? 0, known)}`
    case 'payment_allocations':
      return `Зачёт ${money(c.amount ?? 0, known)}`
    case 'contracts':
      return `Договор ${c.number}`
    case 'prices':
      return c.package_id
        ? `Цена пакета «${id('package_id')}»`
        : `Цена формата «${id('format_id')}»`
    case 'placement_formats':
      return `Расчётная цена формата «${c.name}»`
    case 'users':
      return `Учётная запись ${c.login}`
    case 'advertisers':
      return `${c.kind === 'agency' ? 'Агентство' : 'Клиент'} ${c.name}`
    case 'agency_brands':
      return `Связь агентства ${id('agency_id')} с брендом ${id('brand_id')}`
  }
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

function changesOf(
  row: AuditRow,
  names: AuditNames,
  main: boolean,
): AuditChange[] {
  const { before, after, action, entity } = row
  // У новой цены «было» — прежняя цена: её подставляет запрос.
  const compared = action === 'update' || entity === 'prices'
  return Object.keys({ ...before, ...after })
    .map((column) => {
      // Колонку добавили, а подпись забыли: лучше имя колонки, чем молчание.
      const info = AUDIT_FIELDS[entity][column] ?? { label: column }
      return { column, info }
    })
    .filter(({ column, info }) => {
      if (action === 'update') return true
      if (info.named) return false
      // Автор новой записи в событии и так есть — если это не правка мимо
      // кабинета: у загрузки прайса здесь её источник.
      if (column === 'created_by') {
        return main && (action === 'delete' || !row.actor)
      }
      return main || info.key
    })
    .flatMap(({ column, info }): AuditChange[] => {
      if (info.mark) return [{ label: info.label, from: null, to: null }]
      const show = (value: AuditValues[string] | undefined) =>
        value === undefined || value === null || value === ''
          ? null
          : (info.show ?? plain)(value, names)
      const [from, to] = [show(before[column]), show(after[column])]
      if (from === null && to === null) return []
      return [
        {
          label: info.label,
          from: compared && column in before ? (from ?? 'пусто') : from,
          to: action === 'update' ? (to ?? 'пусто') : to,
        },
      ]
    })
}

function line(
  row: AuditRow,
  names: AuditNames,
  main: boolean,
  inOrder: boolean,
): AuditLine {
  // Второй строкой прайса цену меняют, а не назначают.
  const verb =
    row.entity === 'prices' && row.action === 'insert' && 'price' in row.before
      ? VERBS.prices.update
      : VERBS[row.entity][row.action]
  return {
    text: capital(`${nameOf(row, names, inOrder)} ${verb}`.trim()),
    changes: changesOf(row, names, main),
  }
}

const sectionOf = (entity: AuditEntity) =>
  (Object.keys(AUDIT_SECTIONS) as AuditSection[]).find((s) =>
    (AUDIT_SECTIONS[s].entities as readonly string[]).includes(entity),
  )!

/** Строки, новые сверху, → события в том же порядке. */
export function auditEvents(rows: AuditRow[], names: AuditNames): AuditEvent[] {
  const groups = new Map<string, AuditRow[]>()
  for (const row of rows) {
    // Номера транзакций после переезда базы начинаются заново — берём и время.
    const key = `${row.tx}-${row.at.getTime()}`
    const group = groups.get(key)
    if (group) group.push(row)
    else groups.set(key, [row])
  }
  return [...groups].map(([id, newestFirst]) => {
    const group = newestFirst.toReversed()
    const rank = (r: AuditRow) => MAIN.indexOf(r.entity)
    const main = group.reduce((a, b) => (rank(b) < rank(a) ? b : a))
    const isNote = (r: AuditRow) =>
      r.entity === 'booking_events' && r.action === 'insert'
    const rest = group.filter((r) => r !== main)
    const said = (r: AuditRow) => line(r, names, false, false)
    return {
      id,
      at: main.at.toISOString(),
      actor: main.actor,
      section: sectionOf(main.entity),
      ...line(main, names, true, true),
      notes: rest.filter(isNote).map(said),
      lines: rest.filter((r) => !isNote(r)).map(said),
    }
  })
}
