'use client'

import { useRef, type ReactNode } from 'react'
import { Button } from '@/components/ui/Button'
import { cn } from '@/lib/cn'
import { formatPercent, solidSum } from '@/lib/forms'
import type { orderMoney } from './orderForm'
import type { CheckState } from './slotWatch'

/** Плашка предупреждения, как в прототипе: красная, жёлтая или зелёная. */
function Alert({
  tone,
  children,
}: {
  tone: 'bad' | 'warn' | 'ok'
  children: ReactNode
}) {
  return (
    <li
      className={cn(
        'rounded-md px-3.5 py-2.5 text-[13px] leading-snug [overflow-wrap:anywhere]',
        tone === 'bad' && 'bg-danger/8 text-danger',
        tone === 'warn' && 'bg-warning/10 text-warning',
        tone === 'ok' && 'bg-success/10 text-success',
      )}
    >
      {children}
    </li>
  )
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4">
      <dt className="text-ink-muted">{label}</dt>
      <dd className="font-semibold text-ink tnum">{value}</dd>
    </div>
  )
}

/** Прайс, скидка и «К оплате». */
export function OrderPrice({
  money,
  discount,
}: {
  money: ReturnType<typeof orderMoney>
  /** Скидка выбранного договора, %. */
  discount: number
}) {
  const sum = (n: number) => (money.counted ? solidSum(n) : '—')
  return (
    <>
      <dl className="space-y-1.5 text-sm">
        <Line
          label="Прайс"
          value={money.price === null ? '—' : solidSum(money.price)}
        />
        <Line
          label="Скидка договора"
          value={
            money.discount
              ? `${formatPercent(discount)} · −${solidSum(money.discount)}`
              : discount
                ? formatPercent(discount)
                : 'Нет'
          }
        />
        {money.manual !== 0 && (
          <Line
            label="Своя цена"
            value={`${money.manual > 0 ? '+' : '−'}${solidSum(Math.abs(money.manual))}`}
          />
        )}
      </dl>
      <div className="border-t border-line pt-3">
        <p className="text-xs text-ink-muted">К оплате</p>
        <p className="font-display text-[27px] font-bold leading-tight tracking-[-0.02em] text-ink tnum [overflow-wrap:anywhere]">
          {sum(money.total)}
        </p>
        {money.uncounted > 0 && (
          <p className="text-xs text-ink-muted">
            Позиций без суммы: {money.uncounted}
          </p>
        )}
      </div>
    </>
  )
}

/** Что мешает заказу и что известно о занятости мест. */
export function OrderChecks({
  check,
  blocked,
  soft,
  waiting,
  onRetry,
}: {
  check: CheckState
  /** Не запишем. */
  blocked: string[]
  /** Запишем с причиной. */
  soft: string[]
  /** Сколько дат, сроков и мест ещё не назначено. */
  waiting: number
  onRetry: () => void
}) {
  const status = useRef<HTMLDivElement>(null)
  const left = waiting > 0 && ` Осталось назначить дат и сроков: ${waiting}.`
  return (
    <div
      ref={status}
      role="status"
      tabIndex={-1}
      aria-label="Проверка мест"
      className="outline-none"
    >
      <ul className="space-y-2">
        {blocked.map((text, i) => (
          <Alert key={i + text} tone="bad">
            {text}
          </Alert>
        ))}
        {soft.map((text, i) => (
          <Alert key={i + text} tone="warn">
            {text}
          </Alert>
        ))}
        {check.status === 'failed' && (
          <Alert tone="warn">
            Не удалось проверить, свободны ли места. Оформить заказ можно: места
            проверятся ещё раз при отправке.
            <Button
              variant="secondary"
              size="sm"
              className="mt-2 flex"
              onClick={() => {
                // Кнопка сейчас исчезнет — фокус не должен пропасть с ней.
                status.current?.focus()
                onRetry()
              }}
            >
              Повторить
            </Button>
          </Alert>
        )}
        {check.status === 'done' && !blocked.length && !soft.length && (
          <Alert tone="ok">Назначенные места свободны.{left}</Alert>
        )}
      </ul>
      {check.status === 'checking' && (
        <p className="mt-2 text-xs text-ink-muted">
          Проверяем, свободны ли места…
        </p>
      )}
      {check.status === 'idle' && (
        <p className="text-xs text-ink-muted">
          Назначьте даты — проверим, свободны ли места.
        </p>
      )}
    </div>
  )
}
