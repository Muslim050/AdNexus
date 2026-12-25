import { shortDay } from '@/components/orders/shortDay'
import type { PaymentEntry } from '@/lib/data/payments'
import { formatSum } from '@/lib/forms'

/** Куда ушло поступление: публикации и услуги, с номером заказа. */
export function PaymentParts({ parts }: { parts: PaymentEntry['parts'] }) {
  return (
    <ul className="mt-1 space-y-0.5 text-xs text-ink-soft">
      {parts.map((p) => (
        <li key={p.id} className="[overflow-wrap:anywhere]">
          {[
            p.orderNumber !== null && `Заказ № ${p.orderNumber}`,
            p.name,
            p.date && shortDay(p.date),
            formatSum(p.amount),
          ]
            .filter(Boolean)
            .join(' · ')}
        </li>
      ))}
    </ul>
  )
}
