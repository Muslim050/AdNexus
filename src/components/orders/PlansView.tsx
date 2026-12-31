'use client'

import { useEffect, useRef, useState, useTransition } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { ClipboardList } from 'lucide-react'
import { ListSearch } from '@/components/advertisers/ListSearch'
import { opensCard } from '@/components/advertisers/parts'
import { Badge } from '@/components/ui/Badge'
import { BrandAvatar } from '@/components/ui/BrandAvatar'
import { EmptyState } from '@/components/ui/EmptyState'
import { cn } from '@/lib/cn'
import type { PlanRow } from '@/lib/data/plans'
import { formatSum } from '@/lib/forms'
import { ORDER_STATE, type OrderSummary } from '@/lib/orderPlan'
import { Pager } from './Pager'
import { shortDay } from './shortDay'

interface Props {
  rows: PlanRow[]
  total: number
  page: number
  pageSize: number
  query: string
  canCreate: boolean
}

/** Вкладка «Заказы»: поиск, список и страницы. */
export function PlansView({
  rows,
  total,
  page,
  pageSize,
  query,
  canCreate,
}: Props) {
  const router = useRouter()
  const pathname = usePathname()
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

  return (
    <div className={cn('transition-opacity', pending && 'opacity-60')}>
      {(total > 0 || query || q) && (
        <ListSearch
          value={q}
          onChange={search}
          placeholder="Номер, кампания, рекламодатель, договор или позиция"
          found={query ? total : rows.length}
          total={total}
        />
      )}
      {total === 0 && !query && !q && (
        <EmptyState
          icon={ClipboardList}
          title="Заказов пока нет"
          description={
            canCreate
              ? 'Соберите первый кнопкой «Новый заказ»: публикации, пакеты и услуги одного клиента.'
              : 'Здесь появятся заказы из нескольких публикаций и услуг.'
          }
        />
      )}
      {rows.length > 0 && (
        <>
          <PlansTable className="hidden lg:block" rows={rows} />
          <PlanCards className="lg:hidden" rows={rows} />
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

const planHref = (row: PlanRow) => `/orders/plans/${row.id}`

function PlansTable({
  rows,
  className,
}: {
  rows: PlanRow[]
  className?: string
}) {
  const router = useRouter()
  return (
    <div
      className={cn(
        'overflow-x-auto rounded-xl border border-line bg-surface',
        className,
      )}
    >
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr>
            {[
              '№',
              'Клиент и кампания',
              'Состав',
              'Вышло',
              'Сумма / оплачено',
              'Ближайшая дата',
              'Статус',
            ].map((h) => (
              <th
                key={h}
                className="eyebrow border-b border-line bg-paper/60 px-2.5 py-3 text-left font-semibold text-ink-muted first:pl-4"
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.id}
              onClick={(e) => opensCard(e) && router.push(planHref(row))}
              className="cursor-pointer border-b border-line align-top transition-colors last:border-b-0 hover:bg-indigo-50/40"
            >
              <td className="whitespace-nowrap py-3 pl-4 pr-2.5">
                <Link
                  href={planHref(row)}
                  aria-label={`Заказ № ${row.number}`}
                  className="font-mono font-semibold text-indigo-600 underline-offset-2 tnum hover:underline focus-ring"
                >
                  {row.number}
                </Link>
              </td>
              <td className="max-w-[260px] px-2.5 py-3">
                <Client row={row} />
              </td>
              <td className="max-w-[280px] px-2.5 py-3 text-ink-soft">
                <Contents row={row} />
              </td>
              <td className="whitespace-nowrap px-2.5 py-3 tnum">
                <Released summary={row.summary} />
              </td>
              <td className="px-2.5 py-3 tnum">
                <Money summary={row.summary} />
              </td>
              <td className="whitespace-nowrap px-2.5 py-3 tnum">
                <NextDate summary={row.summary} />
              </td>
              <td className="whitespace-nowrap px-2.5 py-3 pr-4">
                <OrderBadge summary={row.summary} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Заказы карточками — на телефоне и планшете, где таблица не помещается. */
function PlanCards({
  rows,
  className,
}: {
  rows: PlanRow[]
  className?: string
}) {
  return (
    <ul className={cn('grid gap-3 md:grid-cols-2', className)}>
      {rows.map((row) => (
        <li key={row.id} className="min-w-0">
          <Link
            href={planHref(row)}
            className="flex h-full flex-col gap-3 rounded-xl border border-line bg-surface p-4 transition-colors hover:bg-indigo-50/40 focus-ring"
          >
            <span className="flex items-start justify-between gap-3">
              <span className="font-semibold text-ink tnum">
                Заказ № {row.number}
              </span>
              <OrderBadge summary={row.summary} />
            </span>
            <Client row={row} />
            <span className="text-sm text-ink-soft">
              <Contents row={row} />
            </span>
            <span className="mt-auto grid grid-cols-2 gap-3 border-t border-line pt-3 text-sm tnum">
              <span>
                <span className="eyebrow block text-ink-muted">Вышло</span>
                <Released summary={row.summary} />
              </span>
              <span>
                <span className="eyebrow block text-ink-muted">Ближайшая</span>
                <NextDate summary={row.summary} />
              </span>
              <span className="col-span-2">
                <span className="eyebrow block text-ink-muted">
                  Сумма / оплачено
                </span>
                <Money summary={row.summary} />
              </span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  )
}

const Client = ({ row }: { row: PlanRow }) => (
  <span className="flex items-center gap-3">
    <BrandAvatar
      name={row.advertiserName}
      logo={row.advertiserLogo}
      color={row.advertiserColor}
    />
    <span className="min-w-0">
      <span className="block truncate font-semibold text-ink">
        {row.advertiserName}
      </span>
      <span className="block truncate text-xs text-ink-muted">
        {row.campaignName}
      </span>
      {row.agencyName && (
        <span className="block truncate text-xs text-ink-muted">
          через агентство {row.agencyName}
        </span>
      )}
    </span>
  </span>
)

const SHOWN_ITEMS = 3

/** Первые позиции заказа; остальные — числом. */
function Contents({ row: { items } }: { row: PlanRow }) {
  const more = items.length - SHOWN_ITEMS
  return (
    <>
      {items.slice(0, SHOWN_ITEMS).map((item) => (
        <span key={item.id} className="block truncate">
          {item.isPackage && 'Пакет '}
          {item.name}
          {item.quantity > 1 && ` × ${item.quantity.toLocaleString('ru-RU')}`}
        </span>
      ))}
      {more > 0 && (
        <span className="block text-xs text-ink-muted">и ещё {more}</span>
      )}
    </>
  )
}

/** «2 из 5», невышедшие и услуги — строкой ниже. */
function Released({ summary: s }: { summary: OrderSummary }) {
  return (
    <>
      <span className="block font-semibold text-ink">
        {s.publications ? `${s.released} из ${s.publications}` : '—'}
      </span>
      {s.missed > 0 && (
        <span className="block text-xs text-danger">не вышло: {s.missed}</span>
      )}
      {s.services > 0 && (
        <span className="block text-xs text-ink-muted">
          услуги: {s.done} из {s.services}
        </span>
      )}
    </>
  )
}

function Money({ summary: s }: { summary: OrderSummary }) {
  return (
    <>
      <span className="block whitespace-nowrap font-semibold text-ink">
        {formatSum(s.total)}
      </span>
      {s.servicesAmount > 0 && (
        <span className="block text-xs text-ink-muted">
          из них услуги {formatSum(s.servicesAmount)}
        </span>
      )}
      <span className="block whitespace-nowrap text-xs text-ink-muted">
        оплачено {formatSum(s.paid)}
      </span>
    </>
  )
}

function NextDate({ summary: s }: { summary: OrderSummary }) {
  if (!s.nextDate) return <span className="text-ink-muted">—</span>
  return (
    <>
      <span
        className={cn(
          'block font-semibold',
          s.overdue ? 'text-danger' : 'text-ink',
        )}
      >
        {shortDay(s.nextDate)}
      </span>
      {s.overdue && (
        <span className="block text-xs text-danger">ждёт отметки</span>
      )}
    </>
  )
}

export const OrderBadge = ({ summary }: { summary: OrderSummary }) => (
  <Badge tone={ORDER_STATE[summary.state].tone} dot>
    {ORDER_STATE[summary.state].label}
  </Badge>
)
