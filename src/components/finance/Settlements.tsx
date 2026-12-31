'use client'

import { useTransition } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { Kpi } from '@/components/orders/Kpi'
import { Pager } from '@/components/orders/Pager'
import { Badge } from '@/components/ui/Badge'
import { cn } from '@/lib/cn'
import type { PlanRow } from '@/lib/data/plans'
import { formatSum } from '@/lib/forms'
import { paymentState } from '@/lib/orderPlan'

/** Деньги заказов: продажи, оплаты и остаток отдельно. */
export function OrderMoney({
  money,
  costs,
}: {
  money: { count: number; total: number; paid: number; left: number }
  /** null — затраты человеку не видны, вместо них число заказов. */
  costs: { total: number; pending: number } | null
}) {
  return (
    <div className="grid gap-2 sm:grid-cols-2 sm:gap-4 2xl:grid-cols-4">
      <Kpi
        label="Подтверждённые заказы"
        value={formatSum(money.total)}
        note="без одиночных броней"
      />
      <Kpi
        label="Подтверждённые поступления"
        value={formatSum(money.paid)}
        note="зачтено на заказы, без аванса"
      />
      <Kpi
        label="Неоплаченная часть"
        value={formatSum(money.left)}
        note="не равна просроченной задолженности"
      />
      {costs ? (
        <Kpi
          label="Фактические прямые затраты"
          value={formatSum(costs.total)}
          note={
            costs.pending > 0
              ? `из них не подтверждены ${formatSum(costs.pending)}`
              : 'по всем заказам'
          }
        />
      ) : (
        <Kpi
          label="Заказов"
          value={money.count.toLocaleString('ru-RU')}
          note="за всё время"
        />
      )}
    </div>
  )
}

/** «Взаиморасчёты»: по каждому заказу — сколько оплачено и сколько осталось. */
export function Settlements({
  rows,
  total,
  page,
  pageSize,
}: {
  rows: PlanRow[]
  total: number
  page: number
  pageSize: number
}) {
  const router = useRouter()
  const pathname = usePathname()
  const [pending, start] = useTransition()

  return (
    <section
      aria-labelledby="settlements-title"
      className={cn('transition-opacity', pending && 'opacity-60')}
    >
      <h2
        id="settlements-title"
        className="mb-3 font-display text-lg font-bold text-ink"
      >
        Взаиморасчёты
      </h2>
      {rows.length === 0 ? (
        <p className="rounded-xl border border-line bg-hatch px-4 py-10 text-center text-sm text-ink-muted">
          Заказов пока нет. Одиночные брони — ниже, в «По договорам».
        </p>
      ) : (
        <>
          <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
            {rows.map((row) => (
              <li key={row.id}>
                <Settlement row={row} />
              </li>
            ))}
          </ul>
          {total > pageSize && (
            <Pager
              page={page}
              pageSize={pageSize}
              total={total}
              onPage={(n) =>
                start(() =>
                  router.replace(n > 1 ? `${pathname}?page=${n}` : pathname, {
                    scroll: false,
                  }),
                )
              }
            />
          )}
        </>
      )}
    </section>
  )
}

const SHOWN_ITEMS = 3

function Settlement({ row }: { row: PlanRow }) {
  const { total, paid, left } = row.summary
  const state = paymentState(row.summary)
  const more = row.items.length - SHOWN_ITEMS
  return (
    <Link
      href={`/orders/plans/${row.id}`}
      className="block px-4 py-3.5 text-sm transition-colors hover:bg-indigo-50/40 focus-ring"
    >
      <span className="flex items-start justify-between gap-3">
        <span className="min-w-0 [overflow-wrap:anywhere]">
          <span className="block font-semibold text-ink">
            <span className="text-indigo-600 tnum">Заказ № {row.number}</span>
            {' · '}
            {row.advertiserName}
            {row.agencyName && ` через ${row.agencyName}`}
          </span>
          <span className="mt-0.5 block text-xs text-ink-muted tnum">
            {row.items
              .slice(0, SHOWN_ITEMS)
              .map((item) => item.name)
              .join(', ')}
            {more > 0 && ` и ещё ${more}`} · {formatSum(total)}
          </span>
        </span>
        <Badge tone={state.tone}>{state.label}</Badge>
      </span>
      {total > 0 && (
        <span
          aria-hidden="true"
          className="my-2.5 block h-1.5 overflow-hidden rounded-full bg-ink/[0.06]"
        >
          {/* По остатку: переплата одной строки полосу не дополняет. */}
          <span
            className={cn(
              'block h-full rounded-full',
              left === 0 ? 'bg-success' : 'bg-lime-300',
            )}
            style={{ width: `${((total - left) / total) * 100}%` }}
          />
        </span>
      )}
      <span className="flex flex-wrap justify-between gap-x-4 gap-y-1 tnum">
        <span className="text-ink-soft">Оплачено: {formatSum(paid)}</span>
        <span className="font-semibold text-ink">
          Остаток: {formatSum(left)}
        </span>
      </span>
    </Link>
  )
}
