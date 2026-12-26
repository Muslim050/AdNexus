'use client'

import { shortDay } from '@/components/orders/shortDay'
import type { PaymentEntry } from '@/lib/data/payments'
import { formatSum } from '@/lib/forms'
import { sumMoney } from '@/lib/orderPlan'
import { MoneyAction } from './MoneyAction'
import { returnToAdvance } from '@/app/actions/payments'

const partName = (p: PaymentEntry['parts'][number]) =>
  [
    p.orderNumber !== null && `Заказ № ${p.orderNumber}`,
    p.name,
    p.date && shortDay(p.date),
  ]
    .filter(Boolean)
    .join(' · ')

type Whole = Pick<PaymentEntry, 'amount' | 'parts'>

/** Сколько из поступления ещё не зачтено. */
const unspent = (p: Whole) =>
  sumMoney([Number(p.amount), ...p.parts.map((part) => -Number(part.amount))])

/** Перед удалением: откуда уйдут деньги. */
export const deletionWarning = (p: Whole) =>
  `Удалится всё поступление ${formatSum(p.amount)}. Деньги уйдут: ${[
    ...p.parts.map((part) => `${partName(part)} (${formatSum(part.amount)})`),
    ...(unspent(p) > 0 ? [`аванс (${formatSum(unspent(p))})`] : []),
  ].join('; ')}`

/** Куда ушло поступление: публикации, услуги и остаток в авансе. */
export function PaymentParts({
  payment,
  canEdit,
  onReturned,
}: {
  payment: PaymentEntry
  canEdit: boolean
  /** Строка исчезает — фокус переводит список. */
  onReturned: () => void
}) {
  const rest = unspent(payment)
  return (
    <ul className="mt-1 space-y-0.5 text-xs text-ink-soft">
      {payment.parts.map((p) => (
        <li key={p.id} className="flex flex-wrap items-center gap-x-2">
          <span className="[overflow-wrap:anywhere]">
            {partName(p)} · {formatSum(p.amount)}
          </span>
          {canEdit && (
            <ReturnButton id={p.id} name={partName(p)} onDone={onReturned} />
          )}
        </li>
      ))}
      {rest > 0 && (
        <li className="font-semibold text-indigo-600">
          В авансе: {formatSum(rest)}
        </li>
      )}
    </ul>
  )
}

/** Тому, кто вносит оплаты, но не снимает: к кому идти с ошибкой. */
export const RemovalHint = () => (
  <p className="mt-2 text-xs text-ink-muted">
    Ошиблись в оплате? Снять зачёт или удалить поступление могут финансы и
    администратор.
  </p>
)

export const ReturnButton = ({
  id,
  name,
  onDone,
}: {
  id: string
  name: string
  onDone: () => void
}) => (
  <MoneyAction
    link
    action={() => returnToAdvance(id)}
    label={`Вернуть в аванс: ${name}`}
    failed="Не удалось вернуть в аванс. Попробуйте ещё раз."
    onDone={onDone}
  >
    Вернуть в аванс
  </MoneyAction>
)
