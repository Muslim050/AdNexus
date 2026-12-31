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
  auditSearch,
  type AuditChange,
  type AuditEvent,
  type AuditFilters,
  type AuditSection,
} from '@/lib/audit'
import { cn } from '@/lib/cn'
import { formatMoment } from '@/lib/dates'

interface Props {
  events: AuditEvent[]
  total: number
  page: number
  pageSize: number
  people: { id: string; name: string }[]
  filters: AuditFilters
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
  filters,
}: Props) {
  const router = useRouter()
  const pathname = usePathname()
  const [pending, start] = useTransition()
  // Отбор, который уже запросили: ответ ещё идёт, а следующий выбор
  // добавляется к нему, а не к тому, что на экране.
  const [asked, setAsked] = useState(filters)
  const [q, setQ] = useState(filters.q)
  // Адрес сменили не отсюда («Назад», вкладка) — поля идут за ним.
  if (!pending && auditSearch(filters) !== auditSearch(asked)) {
    setAsked(filters)
    setQ(filters.q)
  }

  // Поиск по мере ввода, с небольшой паузой. Ушли со страницы — не ищем.
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])

  // Другой отбор — снова с первой страницы.
  const go = (patch: Partial<AuditFilters>, toPage = 1) => {
    const next = { ...asked, q, ...patch }
    setAsked(next)
    clearTimeout(timer.current)
    const search = auditSearch(next, toPage)
    start(() =>
      router.replace(search ? `${pathname}?${search}` : pathname, {
        scroll: false,
      }),
    )
  }
  const search = (value: string) => {
    setQ(value)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => go({ q: value }), value ? 300 : 0)
  }
  // Кнопка сброса исчезает — фокус остаётся у отбора, а не теряется.
  const top = useRef<HTMLDivElement>(null)
  const reset = () => {
    top.current?.focus()
    setQ('')
    go({ section: '', actor: '', from: '', to: '', q: '' })
  }

  // На экране ещё прежний ответ, а не то, что набрано.
  const searching =
    pending || auditSearch({ ...filters, q }) !== auditSearch(filters)
  const filtered = !!(asked.section || asked.actor || asked.from || asked.to)
  if (!total && !pending && !filtered && !filters.q && !q) {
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
      <div
        ref={top}
        tabIndex={-1}
        className="mb-4 grid gap-3 outline-none sm:grid-cols-2 xl:grid-cols-4"
      >
        <Field label="Раздел">
          <SelectField
            name="section"
            value={asked.section || ALL}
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
            value={asked.actor || ALL}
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
            value={asked.from}
            max={asked.to || null}
            onChange={(from) => go({ from })}
            clearable
          />
        </Field>
        <Field label="По дату">
          <DatePicker
            name="to"
            value={asked.to}
            min={asked.from || null}
            onChange={(to) => go({ to })}
            clearable
          />
        </Field>
      </div>
      {filtered && (
        <p className="mb-3 flex flex-wrap items-baseline gap-x-3 text-sm text-ink-muted">
          {!total && q && !searching
            ? 'Искали только среди отобранного выше.'
            : ''}
          <button
            type="button"
            onClick={reset}
            className="font-semibold text-indigo-600 underline-offset-2 hover:underline focus-ring"
          >
            Сбросить всё
          </button>
        </p>
      )}
      <ListSearch
        value={q}
        onChange={search}
        placeholder="Номер договора или заказа"
        found={total}
        total={total}
        searching={searching}
      />
      {!total && !searching && filtered && !q && (
        <EmptyState
          icon={History}
          title="За этот отбор записей нет"
          description="Выберите другой раздел, сотрудника или даты."
        />
      )}
      {events.length > 0 && (
        <ol className="rounded-xl border border-line bg-surface">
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
        {event.notes.map((note, i) => (
          <div key={i} className="mt-2">
            <p className="text-ink">{note.text}</p>
            <Changes changes={note.changes} />
          </div>
        ))}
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
