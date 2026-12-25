'use client'

import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Plus } from 'lucide-react'
import { addBookingPayment, creditBooking } from '@/app/actions/payments'
import { MoneyAction } from '@/components/payments/MoneyAction'
import { PaymentForm } from '@/components/payments/PaymentForm'
import { ReturnButton } from '@/components/payments/PaymentParts'
import { PaymentRow } from '@/components/payments/PaymentRow'
import { Button } from '@/components/ui/Button'
import { Progress } from '@/components/ui/Progress'
import { cn } from '@/lib/cn'
import { formatSum } from '@/lib/forms'
import { isBundled, type CalendarSlot } from './types'

/**
 * Оплата брони, как в Setanta: сумма, оплачено, остаток и история выплат.
 * admin вносит и удаляет поступления; остальные видят только историю.
 */
export function PaymentsBlock({
  slot,
  canEdit,
}: {
  slot: CalendarSlot
  canEdit: boolean
}) {
  const amount = Number(slot.amount)
  const paid = Number(slot.paid)
  const left = amount - paid
  const advance = Number(slot.advance)
  const pct = amount > 0 ? Math.round((paid / amount) * 100) : 0
  const [adding, setAdding] = useState(false)
  const addButton = useRef<HTMLButtonElement>(null)
  const heading = useRef<HTMLParagraphElement>(null)

  const close = () => {
    // Кнопка вернулась на место формы — возвращаем на неё и фокус.
    flushSync(() => setAdding(false))
    addButton.current?.focus()
  }

  return (
    <div className="space-y-4">
      <dl className="grid gap-px border border-line bg-line sm:grid-cols-3">
        <Money
          label="Сумма"
          value={amount}
          text={isBundled(slot) ? 'в составе пакета' : undefined}
        />
        <Money label="Оплачено" value={paid} tone="success" />
        <Money
          label={left < 0 ? 'Переплата' : 'Остаток'}
          value={Math.abs(left)}
          tone={left > 0 ? 'danger' : left < 0 ? 'warning' : 'success'}
        />
      </dl>
      <div className="space-y-1.5">
        <Progress value={pct} tone={pct >= 100 ? 'success' : 'indigo'} />
        <p className="flex justify-between text-xs text-ink-muted tnum">
          <span>
            {amount > 0
              ? pct >= 100
                ? 'Оплачено полностью'
                : `Оплачено ${pct} %`
              : isBundled(slot)
                ? 'Оплачивается вместе с пакетом'
                : 'Сумма брони не указана'}
          </span>
          <span>Поступлений: {slot.payments.length}</span>
        </p>
      </div>

      {advance > 0 && left > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-l-2 border-info bg-info/8 px-3 py-2 text-sm text-ink-soft">
          <span>Аванс договора: {formatSum(advance)}</span>
          {canEdit && (
            <MoneyAction
              action={() => creditBooking(slot.id)}
              failed="Не удалось зачесть аванс. Попробуйте ещё раз."
              onDone={() => heading.current?.focus()}
            >
              Зачесть {formatSum(Math.min(advance, left))}
            </MoneyAction>
          )}
        </div>
      )}

      <div>
        <div className="mb-2 flex items-center justify-between">
          <p
            ref={heading}
            tabIndex={-1}
            className="eyebrow text-ink-muted outline-none"
          >
            История выплат
          </p>
          {canEdit && !adding && !isBundled(slot) && (
            <Button
              ref={addButton}
              size="sm"
              variant="secondary"
              onClick={() => setAdding(true)}
            >
              <Plus size={14} />
              Внести оплату
            </Button>
          )}
        </div>

        {canEdit && adding && (
          <PaymentForm
            action={addBookingPayment}
            target={{ bookingId: slot.id }}
            onDone={close}
          />
        )}

        {slot.payments.length === 0 ? (
          <p className="bg-hatch px-4 py-5 text-center text-sm text-ink-muted">
            Поступлений пока нет
          </p>
        ) : (
          <ol className="divide-y divide-line border border-line">
            {slot.payments.map((p, i) => (
              <PaymentRow
                key={p.id}
                index={i + 1}
                paymentId={p.paymentId}
                amount={p.amount}
                payment={p}
                canDelete={canEdit}
                onDeleted={() => heading.current?.focus()}
                warning={
                  Number(p.total) > Number(p.amount)
                    ? `Удалится всё поступление ${formatSum(p.total)}, а не только эта часть`
                    : `Поступление ${formatSum(p.total)} удалится совсем`
                }
              >
                <span className="flex flex-wrap gap-x-2 text-xs text-ink-muted">
                  {Number(p.total) > Number(p.amount) && (
                    <span className="py-1">
                      Часть поступления {formatSum(p.total)}
                    </span>
                  )}
                  {canEdit && (
                    <ReturnButton
                      id={p.id}
                      name={formatSum(p.amount)}
                      onDone={() => heading.current?.focus()}
                    />
                  )}
                </span>
              </PaymentRow>
            ))}
          </ol>
        )}
      </div>
    </div>
  )
}

function Money({
  label,
  value,
  text,
  tone,
}: {
  label: string
  value: number
  /** Вместо суммы — когда число ввело бы в заблуждение. */
  text?: string
  tone?: 'success' | 'danger' | 'warning'
}) {
  return (
    <div className="flex items-baseline justify-between gap-3 bg-surface px-3 py-2.5 sm:block">
      <dt className="eyebrow text-ink-muted">{label}</dt>
      <dd
        className={cn(
          'whitespace-nowrap font-display text-[16px] font-bold tnum sm:mt-0.5 sm:truncate',
          tone === 'success' && 'text-success',
          tone === 'danger' && 'text-danger',
          tone === 'warning' && 'text-warning',
          !tone && 'text-ink',
        )}
      >
        {text ?? formatSum(value)}
      </dd>
    </div>
  )
}
