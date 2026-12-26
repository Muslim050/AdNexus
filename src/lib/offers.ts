import type { DocParty, DocRow, DocData } from './documents'
import {
  MAX_PUBLICATIONS,
  amountErrors,
  orderRefusal,
  publicationCount,
  quote,
  servicesOf,
  type OrderCatalog,
  type Quote,
  type Target,
} from './orders'
import { unitCount } from './packages'

/** Позиция КП, как её вводят: даты выходов назначат уже в заказе. */
export interface OfferLine {
  row: number
  kind: Target['kind']
  id: string
  quantity: number
  /** Вписанная сумма; null — по прайсу. */
  amount: number | null
}

export interface OfferRow extends DocRow {
  /** Из чего собрать позицию заказа. */
  kind: Target['kind']
  id: string
  units: number
  amount: number
  /** Сумму вписал сотрудник, а не прайс. */
  manual: boolean
}

/** Снимок КП. Номер, версия и срок — в колонках таблицы. */
export interface OfferData {
  template: number
  takenAt: string
  seller: DocData['seller']
  client: DocParty['name']
  campaign: string
  /** На какой день взяты цены: с него начинают размещение. */
  start: string
  discount: number
  rows: OfferRow[]
  total: number
  note: string
}

/** Новый клиент: карточки в базе ещё нет. */
export const NEW_CLIENT = 'new'

/**
 * Цена позиции КП: все выходы — в один день. В заказе у каждого будет свой, но
 * сумма из принятого КП останется.
 */
export const offerQuote = (
  target: Target,
  quantity: number,
  start: string,
  discount: number,
  manual: number | null,
): Quote =>
  quote(
    target,
    quantity,
    Array.from({ length: publicationCount(target, quantity) }, () => start),
    servicesOf(target, quantity).map(() => start),
    discount,
    manual,
  )

const targetOf = (line: OfferLine, catalog: OrderCatalog) => {
  if (line.kind === 'package') {
    const pkg = catalog.packages.find((p) => p.id === line.id)
    return pkg && ({ kind: 'package', pkg } satisfies Target)
  }
  const format = catalog.formats.find((f) => f.id === line.id)
  return format && ({ kind: 'format', format } satisfies Target)
}

/** Строки КП по прайсу или ошибки полей — ключи те же, что у формы заказа. */
export function offerRows(
  lines: OfferLine[],
  catalog: OrderCatalog,
  start: string,
  discount: number,
):
  | { ok: true; rows: OfferRow[] }
  | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {}
  // Больше заказ не примет — а из КП получается ровно один.
  let publications = 0
  const rows = lines.flatMap((line): OfferRow[] => {
    const target = targetOf(line, catalog)
    const refusal = orderRefusal(target, line.quantity)
    if (!target || refusal) {
      errors[`positions.${line.row}.${refusal?.field ?? 'target'}`] =
        refusal?.message ?? 'Позиция не найдена'
      return []
    }
    publications += publicationCount(target, line.quantity)
    const q = offerQuote(target, line.quantity, start, discount, line.amount)
    const wrong = amountErrors([
      { position: { ...line, slots: [], services: [] }, quote: q },
    ])
    if (q.amount === null || Object.keys(wrong).length) {
      Object.assign(errors, wrong)
      return []
    }
    const isPackage = target.kind === 'package'
    return [
      {
        key: `${line.row}`,
        kind: line.kind,
        id: line.id,
        units: line.quantity,
        name: isPackage ? target.pkg.name : target.format.name,
        about: [
          ...(isPackage
            ? target.pkg.items.map((i) =>
                [
                  `${i.format.name} — ${unitCount(i.quantity * line.quantity, i.format.unit)}`,
                  i.note,
                ]
                  .filter(Boolean)
                  .join(', '),
              )
            : []),
          ...(q.discount
            ? [`Скидка ${q.discount.toLocaleString('ru-RU')} %`]
            : []),
        ],
        quantity: unitCount(line.quantity, isPackage ? '' : target.format.unit),
        amount: q.amount,
        manual: line.amount !== null,
      },
    ]
  })
  if (publications > MAX_PUBLICATIONS) {
    errors.positions = `Выходов в КП — ${publications}, а в заказ войдёт не больше ${MAX_PUBLICATIONS}`
  }
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, rows }
}

export type OfferState = 'open' | 'accepted' | 'expired' | 'old' | 'void'

/** Что с КП сейчас. Принятое по сроку не гаснет. */
export const offerState = (
  o: {
    voidedAt: Date | string | null
    acceptedAt: Date | string | null
    validUntil: string
    /** Есть версия новее. */
    replaced: boolean
  },
  today: string,
): OfferState =>
  o.voidedAt
    ? 'void'
    : o.replaced
      ? 'old'
      : o.acceptedAt
        ? 'accepted'
        : o.validUntil < today
          ? 'expired'
          : 'open'
