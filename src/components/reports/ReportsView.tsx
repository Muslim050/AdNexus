'use client'

import { useEffect, useRef, useState, useTransition } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { FileChartColumn } from 'lucide-react'
import { ListSearch } from '@/components/advertisers/ListSearch'
import { linkButton } from '@/components/errors/ErrorScreen'
import { Pager } from '@/components/orders/Pager'
import { EmptyState } from '@/components/ui/EmptyState'
import { cn } from '@/lib/cn'
import type { ReportRow } from '@/lib/data/clientReports'
import { ReportItem } from './ReportsBlock'

interface Props {
  rows: ReportRow[]
  total: number
  page: number
  pageSize: number
  query: string
  canEdit: boolean
}

/** Раздел «Отчёты»: поиск, список по всем клиентам и страницы. */
export function ReportsView({
  rows,
  total,
  page,
  pageSize,
  query,
  canEdit,
}: Props) {
  const router = useRouter()
  const pathname = usePathname()
  const heading = useRef<HTMLHeadingElement>(null)
  const [pending, start] = useTransition()
  const [q, setQ] = useState(query)
  // Запрос в адресе сменили не отсюда («Назад», вкладка) — поле идёт за ним.
  const [sent, setSent] = useState(query)
  if (!pending && query !== sent) {
    setSent(query)
    setQ(query)
  }

  const go = (next: { q: string; page?: number }) => {
    const params = new URLSearchParams()
    const value = next.q.trim().slice(0, 100)
    setSent(value)
    if (value) params.set('q', value)
    if (next.page && next.page > 1) params.set('page', String(next.page))
    start(() => router.replace(`${pathname}?${params}`, { scroll: false }))
  }

  // Поиск по мере ввода, с небольшой паузой. Ушли со страницы — не ищем.
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const search = (value: string) => {
    setQ(value)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => go({ q: value }), value ? 300 : 0)
  }

  if (total === 0 && !query && !q) {
    return (
      <EmptyState
        icon={FileChartColumn}
        title="Отчётов пока нет"
        description="Отчёт создают в карточке договора или заказа, и он появляется здесь."
        action={
          <Link href="/orders/finance" className={linkButton(true)}>
            Открыть договоры
          </Link>
        }
      />
    )
  }

  return (
    <div className={cn('transition-opacity', pending && 'opacity-60')}>
      <ListSearch
        value={q}
        onChange={search}
        placeholder="Клиент, номер договора или заказа"
        found={query ? total : rows.length}
        total={total}
        // На экране ещё прежний ответ, а не то, что набрано.
        searching={pending || q.trim().slice(0, 100) !== query}
      />
      {rows.length > 0 && (
        <>
          <h2
            ref={heading}
            tabIndex={-1}
            className="mb-3 font-display text-lg font-bold text-ink outline-none"
          >
            {query ? 'Найдено' : 'Всего'}: {total}
          </h2>
          <ul className="divide-y divide-line rounded-xl border border-line bg-surface">
            {rows.map((r) => (
              <ReportItem
                key={r.id}
                report={r}
                canEdit={canEdit}
                onRevoked={() => heading.current?.focus()}
                source={<Source report={r} />}
              />
            ))}
          </ul>
        </>
      )}
      {total > 0 && (
        <Pager
          page={page}
          pageSize={pageSize}
          total={total}
          onPage={(n) => {
            clearTimeout(timer.current)
            go({ q, page: n })
          }}
        />
      )}
    </div>
  )
}

/** Клиент и карточка, где отчёт создали. Заказ отменили — ведём в договор. */
function Source({ report: r }: { report: ReportRow }) {
  return (
    <p className="mt-1 flex flex-wrap gap-x-3 text-[13px] text-ink-soft">
      <span className="[overflow-wrap:anywhere]">{r.clientName}</span>
      <Link
        href={
          r.orderId
            ? `/orders/plans/${r.orderId}`
            : `/orders/finance/${r.contractId}`
        }
        className="font-semibold text-indigo-600 underline-offset-2 hover:underline focus-ring"
      >
        {r.orderId ? 'Открыть заказ' : 'Открыть договор'}
      </Link>
    </p>
  )
}
