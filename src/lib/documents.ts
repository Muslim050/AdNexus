import { showText } from './banners'
import { formatDay } from './dates'
import { unitCount } from './packages'

/** Документы заказа. КП сюда не входит: у него ещё нет ни договора, ни заказа. */
export const DOC_KINDS = {
  invoice: 'Счёт',
  act: 'Акт',
  spec: 'Спецификация',
} as const
export type DocKind = keyof typeof DOC_KINDS

export const isDocKind = (value: string): value is DocKind =>
  Object.hasOwn(DOC_KINDS, value)

/** Сколько дней документ открывается по ссылке без входа. */
export const DOC_LINK_DAYS = 90

/** Вид бланка. Поменяли бланк — новый номер: старые снимки знают свой. */
const TEMPLATE = 1

export interface DocParty {
  name: string
  requisites: string
}

export interface DocRow {
  /** Публикация, услуга или позиция заказа: по нему акты не повторяют строк. */
  key: string
  name: string
  /** Даты выхода, сроки, скидка. */
  about: string[]
  quantity: string
  /** null — входит в цену пакета. */
  amount: number | null
}

/** Снимок документа. Номер и версия — в колонках таблицы. */
export interface DocData {
  template: number
  takenAt: string
  seller: DocParty & { signer: string; vatNote: string }
  buyer: DocParty
  contract: { number: string; date: string | null }
  order: number
  brand: string
  campaign: string
  rows: DocRow[]
  total: number
  /** Счёт: сколько оплатить по нему и до какого дня. */
  toPay?: number
  payBy?: string | null
  /** Акт: по какой день включительно; '' — всё, что сделано. */
  until?: string
  note: string
}

/** Из чего собирают документ — карточка заказа. */
export interface DocSource {
  items: {
    id: string
    name: string
    unit: string
    quantity: number
    discount: string
    amount: string
    slots: {
      id: string
      date: string
      time: string
      formatName: string
      amount: string
      fact: { outcome: string } | null
    }[]
    services: {
      id: string
      name: string
      unit: string
      quantity: number
      note: string
      dueDate: string
      /** Первый день показа баннера; null — не баннер. */
      startDate: string | null
      doneAt: string | null
    }[]
  }[]
}

/** Счёт и спецификация — весь заказ по позициям. */
export const orderRows = (
  { items }: DocSource,
  /** С графиком выхода: он нужен спецификации. */
  withPlan: boolean,
): DocRow[] =>
  items.map((i) => ({
    key: i.id,
    name: i.name,
    about: [
      ...(withPlan
        ? [
            ...i.slots.map(
              (s) =>
                `${formatDay(s.date)}, ${s.time}${s.formatName === i.name ? '' : ` — ${s.formatName}`}`,
            ),
            ...i.services.map((s) =>
              [
                `${s.startDate ? showText(s.startDate, s.dueDate) : `до ${formatDay(s.dueDate)}`} — ${s.name}, ${unitCount(s.quantity, s.unit)}`,
                s.note,
              ]
                .filter(Boolean)
                .join(', '),
            ),
          ]
        : []),
      ...(Number(i.discount)
        ? [`Скидка ${Number(i.discount).toLocaleString('ru-RU')} %`]
        : []),
    ],
    quantity: unitCount(i.quantity, i.unit),
    amount: Number(i.amount),
  }))

/** День по Ташкенту: у момента в UTC он может быть вчерашним. */
export const dayInTashkent = (moment: string) =>
  new Date(moment).toLocaleDateString('sv-SE', { timeZone: 'Asia/Tashkent' })

/**
 * Акт — только сделанное: вышедшие публикации и выполненные услуги, которых ещё
 * нет в других актах (`taken`). Цена услуги из пакета с публикациями уже в них.
 */
export const actRows = (
  { items }: DocSource,
  taken: ReadonlySet<string>,
  /** Включительно; '' — без границы. */
  until = '',
): DocRow[] =>
  items.flatMap((i) => {
    const inTime = (day: string) => !until || day <= until
    const slots = i.slots
      .filter((s) => s.fact?.outcome === 'published' && inTime(s.date))
      .map((s) => ({
        key: s.id,
        name: s.formatName,
        about: [
          `Вышла ${formatDay(s.date)}, ${s.time}`,
          ...(s.formatName === i.name ? [] : [i.name]),
        ],
        quantity: unitCount(1, ''),
        amount: Number(s.amount),
      }))
    const done = i.services.filter(
      (s) => s.doneAt && inTime(dayInTashkent(s.doneAt)),
    )
    const services =
      i.slots.length > 0
        ? done.map((s) => ({
            key: s.id,
            name: s.name,
            about: [i.name],
            quantity: unitCount(s.quantity, s.unit),
            amount: null,
          }))
        : // Цена у позиции одна, поэтому в акт она идёт целиком и когда готова вся.
          done.length > 0 && done.length === i.services.length
          ? [
              {
                key: i.id,
                name: i.name,
                about: i.services
                  .filter((s) => s.name !== i.name)
                  .map((s) => `${s.name}, ${unitCount(s.quantity, s.unit)}`),
                quantity: unitCount(i.quantity, i.unit),
                amount: Number(i.amount),
              },
            ]
          : []
    return [...slots, ...services].filter((r) => !taken.has(r.key))
  })

/** Сумма строк в целых тийинах: 0,1 + 0,2 здесь ровно 0,3. */
export const rowsTotal = (rows: Pick<DocRow, 'amount'>[]) =>
  rows.reduce((sum, r) => sum + Math.round((r.amount ?? 0) * 100), 0) / 100

export const buildDocument = (
  fields: Omit<DocData, 'template' | 'total' | 'takenAt'>,
  now: Date,
): DocData => ({
  template: TEMPLATE,
  takenAt: now.toISOString(),
  ...fields,
  total: rowsTotal(fields.rows),
})

/** Что с документом сейчас. */
export type DocState = 'draft' | 'signed' | 'old' | 'void'
export const docState = (d: {
  voidedAt: Date | string | null
  signed: boolean
  /** Есть версия новее. */
  replaced: boolean
}): DocState =>
  d.voidedAt ? 'void' : d.signed ? 'signed' : d.replaced ? 'old' : 'draft'

export const docTitle = (d: { kind: DocKind; number: number }) =>
  `${DOC_KINDS[d.kind]} № ${d.number}`
