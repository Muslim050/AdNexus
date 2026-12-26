import { cn } from '@/lib/cn'
import type { Totals } from '@/lib/finance'
import { formatSum } from '@/lib/forms'

/** Начислено, оплачено, осталось, просрочено — колонками; на телефоне друг под другом. */
export function MoneyCells({
  totals: t,
  strong,
  withAdvance,
}: {
  totals: Totals
  strong?: boolean
  /** Аванс бывает только у договора и клиента. */
  withAdvance?: boolean
}) {
  return (
    <span
      className={cn(
        'grid gap-x-4 gap-y-1 text-sm tnum',
        withAdvance
          ? 'sm:grid-cols-3 md:grid-cols-5 xl:w-[780px]'
          : 'sm:grid-cols-2 md:grid-cols-4 xl:w-[620px]',
      )}
    >
      <Cell label="Начислено" value={t.total} strong={strong}>
        {t.requests > 0 && (
          <span className="block text-xs font-normal text-ink-muted">
            из них заявки {formatSum(t.requests)}
          </span>
        )}
      </Cell>
      <Cell label="Оплачено" value={t.paid} strong={strong} />
      <Cell label="Осталось" value={t.left} strong={strong}>
        {t.undated > 0 && (
          <span className="block text-xs font-normal text-ink-muted">
            без срока {formatSum(t.undated)}
          </span>
        )}
      </Cell>
      <Cell
        label="Просрочено"
        value={t.late}
        strong={strong}
        className={t.late > 0 ? 'text-danger' : undefined}
      >
        {t.late > 0 && (
          <span className="block text-xs font-normal text-danger">
            {t.lateDays} дн.
          </span>
        )}
      </Cell>
      {withAdvance && <Cell label="Аванс" value={t.advance} strong={strong} />}
    </span>
  )
}

function Cell({
  label,
  value,
  strong,
  className,
  children,
}: {
  label: string
  value: number
  strong?: boolean
  className?: string
  children?: React.ReactNode
}) {
  return (
    <span className="flex justify-between gap-3 sm:block">
      <span className="eyebrow text-ink-muted sm:block">{label}</span>
      <span
        className={cn(
          'text-right text-ink sm:text-left',
          strong && 'font-bold',
        )}
      >
        <span className={cn('block whitespace-nowrap', className)}>
          {formatSum(value)}
        </span>
        {children}
      </span>
    </span>
  )
}
