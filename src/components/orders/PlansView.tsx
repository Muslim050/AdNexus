'use client'

import { useEffect, useRef, useState, useTransition } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { ClipboardList } from 'lucide-react'
import { ListSearch } from '@/components/advertisers/ListSearch'
import { opensCard } from '@/components/advertisers/parts'
import { Badge } from '@/components/ui/Badge'
import { BrandAvatar } from '@/components/ui/BrandAvatar'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { SelectField } from '@/components/ui/SelectField'
import { cn } from '@/lib/cn'
import type { PlanRow } from '@/lib/data/plans'
import { solidSum } from '@/lib/forms'
import {
  ORDER_STATE,
  PLAN_FILTERS,
  paymentState,
  planFilter,
  type OrderSummary,
  type PlanFilter,
} from '@/lib/orderPlan'
import { Pager } from './Pager'
import { shortDay } from './shortDay'

interface Props {
  rows: PlanRow[]
  total: number
  page: number
  pageSize: number
  query: string
  filter: PlanFilter
  canCreate: boolean
}

/** Реестр заказов: фильтр, поиск, список и страницы. */
export function PlansView({
  rows,
  total,
  page,
  pageSize,
  query,
  filter,
  canCreate,
}: Props) {
  const router = useRouter()
  const pathname = usePathname()
  const [pending, start] = useTransition()
  const [q, setQ] = useState(query)
  // Адрес сменили не отсюда («Назад», вкладка) — поиск и фильтр идут за ним.
  const [sent, setSent] = useState({
    q: query,
    state: filter,
    left: false,
  })
  if (!pending && (sent.left || query !== sent.q || filter !== sent.state)) {
    setSent({ q: query, state: filter, left: false })
    setQ(query)
  }

  const go = (next: { q: string; state: PlanFilter; page?: number }) => {
    const params = new URLSearchParams()
    const value = next.q.trim().slice(0, 100)
    setSent({ q: value, state: next.state, left: false })
    if (next.state !== 'all') params.set('state', next.state)
    if (value) params.set('q', value)
    if (next.page && next.page > 1) params.set('page', String(next.page))
    start(() => router.replace(`${pathname}?${params}`, { scroll: false }))
  }

  // Поиск по мере ввода, с небольшой паузой. Ушли со страницы — не ищем, а
  // недописанное забываем: Next её прячет, и по «Назад» поле спорило бы со списком.
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(
    () => () => {
      clearTimeout(timer.current)
      setSent((s) => ({ ...s, left: true }))
    },
    [],
  )
  const search = (value: string) => {
    setQ(value)
    clearTimeout(timer.current)
    timer.current = setTimeout(
      () => go({ q: value, state: sent.state }),
      value ? 300 : 0,
    )
  }
  const pick = (state: PlanFilter) => {
    clearTimeout(timer.current)
    go({ q, state })
  }

  const filterBox = useRef<HTMLDivElement>(null)
  // Кнопка исчезнет вместе с пустым списком — фокус переводим на фильтр.
  const showAll = () => {
    filterBox.current?.querySelector('button')?.focus()
    pick('all')
  }

  if (total === 0 && !query && !q && filter === 'all' && !pending) {
    return (
      <EmptyState
        icon={ClipboardList}
        title="Заказов пока нет"
        description={
          canCreate
            ? 'Соберите первый кнопкой «Новый заказ»: публикации, пакеты и услуги одного клиента.'
            : 'Здесь появятся заказы из нескольких публикаций и услуг.'
        }
      />
    )
  }

  const nothing =
    filter === 'open'
      ? 'Заказов в работе нет.'
      : 'Исполненных заказов пока нет.'
  // На экране ещё прежний ответ, а не то, что набрано.
  const searching = pending || q.trim().slice(0, 100) !== query
  return (
    <section
      aria-labelledby="plans-title"
      className={cn('transition-opacity', pending && 'opacity-60')}
    >
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2
          id="plans-title"
          className="font-display text-lg font-bold text-ink"
        >
          Реестр заказов
        </h2>
        <div ref={filterBox} className="w-40 shrink-0">
          <SelectField
            name="planFilter"
            label="Фильтр заказов"
            value={sent.state}
            onChange={(value) => pick(planFilter(value))}
            options={[...PLAN_FILTERS]}
          />
        </div>
      </div>
      <ListSearch
        value={q}
        onChange={search}
        placeholder="Номер, кампания, рекламодатель, договор или позиция"
        found={query ? total : rows.length}
        total={total}
        searching={searching}
      />
      {/* Итог фильтра — для экранного диктора; с поиском говорит ListSearch. */}
      <p role="status" className="sr-only">
        {filter !== 'all' && !q && !searching
          ? total
            ? `Заказов: ${total}`
            : nothing
          : ''}
      </p>
      {total === 0 && filter !== 'all' && !searching && (
        <div
          className={cn(
            'flex flex-col items-center gap-3 text-center text-sm text-ink-muted',
            query
              ? 'pt-4'
              : 'rounded-xl border border-line bg-hatch px-6 py-14',
          )}
        >
          <p>{query ? `Искали только в «${filterLabel(filter)}».` : nothing}</p>
          <Button variant="secondary" size="sm" onClick={showAll}>
            {query ? 'Искать среди всех заказов' : 'Показать все заказы'}
          </Button>
        </div>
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
            go({ q, state: sent.state, page: n })
          }}
        />
      )}
    </section>
  )
}

const filterLabel = (filter: PlanFilter) =>
  PLAN_FILTERS.find((f) => f.value === filter)?.label

const planHref = (row: PlanRow) => `/orders/plans/${row.id}`

const openLook =
  'inline-flex h-9 items-center justify-center rounded-md border border-input bg-surface px-3.5 text-[12.5px] font-semibold text-ink'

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
              'Заказ / клиент',
              'Продукт',
              'Исполнение',
              'Оплата',
              'Сумма',
              '',
            ].map((h) => (
              <th
                key={h}
                className="eyebrow border-b border-line bg-paper/60 px-2.5 py-3 text-left font-semibold text-ink-muted first:pl-4 last:pr-4"
              >
                {h || <span className="sr-only">Действия</span>}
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
              <td className="max-w-[260px] py-3 pl-4 pr-2.5">
                <Client row={row} numbered />
              </td>
              <td className="max-w-[240px] px-2.5 py-3 text-ink-soft">
                <Contents row={row} />
              </td>
              <td className="px-2.5 py-3 tnum">
                <Progress summary={row.summary} />
              </td>
              <td className="whitespace-nowrap px-2.5 py-3 tnum">
                <Payment summary={row.summary} />
              </td>
              <td className="whitespace-nowrap px-2.5 py-3 tnum">
                <Total summary={row.summary} />
              </td>
              <td className="py-2.5 pl-2.5 pr-4 text-right">
                <Link
                  href={planHref(row)}
                  aria-label={`Открыть заказ № ${row.number}`}
                  className={cn(openLook, 'hover:border-ink focus-ring')}
                >
                  Открыть
                </Link>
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
            <span className="text-sm tnum">
              <Released summary={row.summary} />
            </span>
            <span className="mt-auto flex items-start justify-between gap-3 border-t border-line pt-3 text-sm tnum">
              <span>
                <Total summary={row.summary} />
              </span>
              <span className="text-right">
                <Payment summary={row.summary} />
              </span>
            </span>
            <span aria-hidden="true" className={openLook}>
              Открыть
            </span>
          </Link>
        </li>
      ))}
    </ul>
  )
}

const Client = ({
  row,
  numbered = false,
}: {
  row: PlanRow
  /** Номер заказа над клиентом — в таблице. */
  numbered?: boolean
}) => (
  <span className="flex items-center gap-3">
    <BrandAvatar
      name={row.advertiserName}
      logo={row.advertiserLogo}
      color={row.advertiserColor}
    />
    <span className="min-w-0">
      {numbered && (
        <span className="block font-semibold text-indigo-600 tnum">
          Заказ № {row.number}
        </span>
      )}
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
        <span key={item.id} className="block [overflow-wrap:anywhere]">
          {item.isPackage && 'Пакет '}
          {item.name}
          {item.quantity > 1 &&
            ` ×\u00a0${item.quantity.toLocaleString('ru-RU')}`}
        </span>
      ))}
      {more > 0 && (
        <span className="block text-xs text-ink-muted">и ещё {more}</span>
      )}
    </>
  )
}

const Progress = ({ summary }: { summary: OrderSummary }) => (
  <>
    <OrderBadge summary={summary} />
    <span className="mt-1.5 block">
      <Released summary={summary} />
    </span>
  </>
)

/** «Вышло 2 из 5», невышедшие, услуги и ближайшая дата. */
function Released({ summary: s }: { summary: OrderSummary }) {
  return (
    <>
      {s.publications > 0 && (
        <span className="block text-xs text-ink-soft">
          вышло {s.released} из {s.publications}
        </span>
      )}
      {s.missed > 0 && (
        <span className="block text-xs text-danger">не вышло: {s.missed}</span>
      )}
      {s.services > 0 && (
        <span className="block text-xs text-ink-soft">
          услуги: {s.done} из {s.services}
        </span>
      )}
      {s.nextDate && (
        <span
          className={cn(
            'block text-xs',
            s.overdue ? 'text-danger' : 'text-ink-muted',
          )}
        >
          {s.overdue ? 'ждёт отметки: ' : 'ближайшая: '}
          {shortDay(s.nextDate)}
        </span>
      )}
    </>
  )
}

function Payment({ summary: s }: { summary: OrderSummary }) {
  const state = paymentState(s)
  return (
    <>
      <Badge tone={state.tone}>{state.label}</Badge>
      {s.left > 0 && s.paid > 0 && (
        <span className="mt-1.5 block text-xs text-ink-muted">
          оплачено {solidSum(s.paid)}
        </span>
      )}
      {s.late > 0 && (
        <span className="mt-1 block text-xs text-danger">
          просрочено {solidSum(s.late)}
        </span>
      )}
    </>
  )
}

function Total({ summary: s }: { summary: OrderSummary }) {
  return (
    <>
      <span className="block font-semibold text-ink">{solidSum(s.total)}</span>
      {s.servicesAmount > 0 && (
        <span className="block text-xs text-ink-muted">
          из них услуги {solidSum(s.servicesAmount)}
        </span>
      )}
    </>
  )
}

export const OrderBadge = ({ summary }: { summary: OrderSummary }) => (
  <Badge tone={ORDER_STATE[summary.state].tone} dot>
    {ORDER_STATE[summary.state].label}
  </Badge>
)
