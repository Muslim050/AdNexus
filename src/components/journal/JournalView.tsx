'use client'

import { useEffect, useRef, useState, useTransition } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { ArrowRight, ChevronDown, History } from 'lucide-react'
import { ListSearch } from '@/components/advertisers/ListSearch'
import { Pager } from '@/components/orders/Pager'
import { Badge, type BadgeTone } from '@/components/ui/Badge'
import { DatePicker } from '@/components/ui/DatePicker'
import { EmptyState } from '@/components/ui/EmptyState'
import { Field } from '@/components/ui/Field'
import { SelectField } from '@/components/ui/SelectField'
import {
  AUDIT_SECTIONS,
  type AuditChange,
  type AuditEvent,
  type AuditSection,
} from '@/lib/audit'
import { cn } from '@/lib/cn'
import { formatMoment } from '@/lib/dates'

interface Query {
  section: AuditSection | ''
  actor: string
  from: string
  to: string
  q: string
}

interface Props {
  events: AuditEvent[]
  total: number
  page: number
  pageSize: number
  people: { id: string; name: string }[]
  query: Query
}

const TONE: Record<AuditSection, BadgeTone> = {
  orders: 'indigo',
  payments: 'success',
  contracts: 'info',
  prices: 'lime',
  access: 'warning',
}

const ALL = 'all'

/** Журнал: отбор, события и страницы. */
export function JournalView({
  events,
  total,
  page,
  pageSize,
  people,
  query,
}: Props) {
  const router = useRouter()
  const pathname = usePathname()
  const [pending, start] = useTransition()
  const [q, setQ] = useState(query.q)
  // Запрос в адресе сменили не отсюда («Назад», вкладка) — поле идёт за ним.
  const [sent, setSent] = useState(query.q)
  if (!pending && query.q !== sent) {
    setSent(query.q)
    setQ(query.q)
  }

  // Поиск по мере ввода, с небольшой паузой. Ушли со страницы — не ищем.
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])

  // Другой отбор — снова с первой страницы.
  const go = (patch: Partial<Query>, toPage = 1) => {
    const next = { ...query, q, ...patch }
    next.q = next.q.trim().slice(0, 100)
    setSent(next.q)
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(next)) {
      if (value) params.set(key, value)
    }
    if (toPage > 1) params.set('page', String(toPage))
    clearTimeout(timer.current)
    start(() => router.replace(`${pathname}?${params}`, { scroll: false }))
  }

  const search = (value: string) => {
    setQ(value)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => go({ q: value }), value ? 300 : 0)
  }

  const filtered = !!(query.section || query.actor || query.from || query.to)
  if (!total && !filtered && !query.q && !q) {
    return (
      <EmptyState
        icon={History}
        title="Записей пока нет"
        description="Журнал ведётся с момента включения: прежних правок в нём нет. Первая же правка цены, договора, заказа, оплаты или прав появится здесь."
      />
    )
  }

  return (
    <div className={cn('transition-opacity', pending && 'opacity-60')}>
      <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Field label="Раздел">
          <SelectField
            name="section"
            value={query.section || ALL}
            onChange={(v) =>
              go({ section: v === ALL ? '' : (v as AuditSection) })
            }
            options={[
              { value: ALL, label: 'Все разделы' },
              ...Object.entries(AUDIT_SECTIONS).map(([value, { label }]) => ({
                value,
                label,
              })),
            ]}
          />
        </Field>
        <Field label="Кто менял">
          <SelectField
            name="actor"
            value={query.actor || ALL}
            onChange={(v) => go({ actor: v === ALL ? '' : v })}
            options={[
              { value: ALL, label: 'Все' },
              ...people.map((p) => ({ value: p.id, label: p.name })),
            ]}
          />
        </Field>
        <Field label="С даты">
          <DatePicker
            name="from"
            value={query.from}
            max={query.to || null}
            onChange={(from) => go({ from })}
            clearable
          />
        </Field>
        <Field label="По дату">
          <DatePicker
            name="to"
            value={query.to}
            min={query.from || null}
            onChange={(to) => go({ to })}
            clearable
          />
        </Field>
      </div>
      <ListSearch
        value={q}
        onChange={search}
        placeholder="Номер договора или заказа"
        found={total}
        total={total}
      />
      {!total && !q && (
        <EmptyState
          icon={History}
          title="За этот отбор записей нет"
          description="Выберите другой раздел, сотрудника или даты."
        />
      )}
      {events.length > 0 && (
        <ol className="border border-line bg-surface">
          {events.map((event) => (
            <Event key={event.id} event={event} />
          ))}
        </ol>
      )}
      {total > 0 && (
        <Pager
          page={page}
          pageSize={pageSize}
          total={total}
          onPage={(n) => go({}, n)}
        />
      )}
    </div>
  )
}

function Event({ event }: { event: AuditEvent }) {
  return (
    <li className="grid gap-x-6 gap-y-2 border-b border-line px-4 py-4 text-sm last:border-b-0 md:grid-cols-[190px_1fr]">
      <div className="flex flex-wrap items-baseline gap-x-3 md:block">
        <time
          dateTime={event.at}
          className="block font-mono text-[13px] text-ink-muted tnum"
        >
          {formatMoment(event.at)}
        </time>
        <span className="block font-semibold text-ink [overflow-wrap:anywhere] md:mt-1">
          {event.actor || 'Вне кабинета'}
        </span>
      </div>
      <div className="min-w-0">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1.5">
          <p className="min-w-0 font-semibold text-ink [overflow-wrap:anywhere]">
            {event.text}
          </p>
          <Badge tone={TONE[event.section]}>
            {AUDIT_SECTIONS[event.section].label}
          </Badge>
        </div>
        <Changes changes={event.changes} />
        {event.lines.length > 0 && (
          <details className="group mt-2">
            <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-[13px] font-semibold text-indigo-600 underline-offset-2 hover:underline focus-ring [&::-webkit-details-marker]:hidden">
              Вместе с этим: {event.lines.length}
              <ChevronDown
                size={14}
                aria-hidden="true"
                className="transition-transform group-open:rotate-180"
              />
            </summary>
            <ul className="mt-2 space-y-2 border-l-2 border-line pl-3">
              {event.lines.map((line, i) => (
                // Событие не меняется: порядок строк постоянный.
                <li key={i}>
                  <p className="text-ink [overflow-wrap:anywhere]">
                    {line.text}
                  </p>
                  <Changes changes={line.changes} />
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </li>
  )
}

function Changes({ changes }: { changes: AuditChange[] }) {
  if (!changes.length) return null
  return (
    <ul className="mt-1 space-y-0.5 text-ink-soft">
      {changes.map(({ label, from, to }) => (
        <li key={label} className="[overflow-wrap:anywhere]">
          {from === null && to === null ? (
            label
          ) : (
            <>
              <span className="text-ink-muted">{label}: </span>
              {from !== null && (
                <span className={cn(to !== null && 'text-ink-muted')}>
                  {from}
                </span>
              )}
              {from !== null && to !== null && (
                <>
                  <ArrowRight
                    size={13}
                    aria-hidden="true"
                    className="mx-1.5 inline text-ink-muted"
                  />
                  <span className="sr-only"> стало </span>
                </>
              )}
              {to !== null && (
                <span className="font-semibold text-ink">{to}</span>
              )}
            </>
          )}
        </li>
      ))}
    </ul>
  )
}
