'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { Copy, ExternalLink, FileChartColumn } from 'lucide-react'
import { revokeReport } from '@/app/actions/clientReports'
import { Badge, type BadgeTone } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { useConfirm } from '@/components/ui/Confirm'
import { Input } from '@/components/ui/Field'
import { useToast } from '@/components/ui/Toast'
import type { ReportState } from '@/lib/clientReport'
import type { ReportRow, ReportTarget } from '@/lib/data/clientReports'
import { formatMoment } from '@/lib/dates'
import { safeAction } from '@/lib/safeAction'
import { ReportForm } from './ReportForm'

const STATE: Record<ReportState, { label: string; tone: BadgeTone }> = {
  live: { label: 'Открыта', tone: 'success' },
  expired: { label: 'Срок вышел', tone: 'muted' },
  revoked: { label: 'Отозвана', tone: 'danger' },
}

/** «Отчёты клиенту» договора или заказа: версии и ссылки на них. */
export function ReportsBlock({
  target,
  agencyName,
  reports,
  canEdit,
  createLabel = 'Создать отчёт',
}: {
  target: ReportTarget
  /** Заказ оформлен по договору этого агентства. */
  agencyName?: string | null
  reports: ReportRow[]
  canEdit: boolean
  createLabel?: string
}) {
  const [creating, setCreating] = useState(false)
  const createButton = useRef<HTMLButtonElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const list = useRef<HTMLUListElement>(null)
  /** Верхний отчёт до создания; null — новый отчёт не ждём. */
  const before = useRef<string | null>(null)
  const newest = reports[0]?.id ?? ''

  // Новый отчёт появился в списке — фокус на его «Скопировать ссылку».
  useEffect(() => {
    if (before.current === null || before.current === newest) return
    before.current = null
    list.current?.querySelector('button')?.focus()
  }, [newest])

  const open = () => {
    before.current = null
    setCreating(true)
  }
  const cancel = () => {
    flushSync(() => setCreating(false))
    createButton.current?.focus()
  }

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2
          ref={heading}
          tabIndex={-1}
          className="font-display text-lg font-bold text-ink outline-none"
        >
          Отчёты клиенту: {reports.length}
        </h2>
        {canEdit && !creating && (
          <Button
            ref={createButton}
            size="sm"
            variant="secondary"
            onClick={open}
          >
            <FileChartColumn size={15} />
            {createLabel}
          </Button>
        )}
      </div>
      {canEdit && creating && (
        <ReportForm
          target={target}
          agencyName={agencyName}
          onCancel={cancel}
          onDone={() => {
            before.current = newest
            flushSync(() => setCreating(false))
            // Дальше его заберёт новая строка, когда придёт список.
            heading.current?.focus()
          }}
        />
      )}
      {reports.length === 0 ? (
        <p className="bg-hatch px-4 py-5 text-center text-sm text-ink-muted">
          Отчётов пока нет
        </p>
      ) : (
        <ul
          ref={list}
          className="divide-y divide-line rounded-xl border border-line bg-surface"
        >
          {reports.map((r) => (
            <ReportItem
              key={r.id}
              report={r}
              canEdit={canEdit}
              onRevoked={() =>
                (createButton.current ?? heading.current)?.focus()
              }
            />
          ))}
        </ul>
      )}
    </section>
  )
}

/** Строка отчёта: что в нём, ссылка и отзыв. */
export function ReportItem({
  report: r,
  canEdit,
  onRevoked,
  source,
}: {
  report: ReportRow
  canEdit: boolean
  onRevoked: () => void
  /** Чей отчёт и откуда — в списке по всем клиентам. */
  source?: ReactNode
}) {
  const toast = useToast()
  const confirm = useConfirm()
  const [pending, setPending] = useState(false)
  /** Буфер недоступен — ссылку показываем полем, чтобы скопировали сами. */
  const [manual, setManual] = useState('')
  const state = STATE[r.state]

  const copy = async () => {
    const link = new URL(r.href, window.location.origin).href
    try {
      await navigator.clipboard.writeText(link)
      toast.success('Ссылка скопирована')
    } catch {
      setManual(link)
    }
  }
  const revoke = async () => {
    const sure = await confirm({
      title: 'Отозвать ссылку?',
      description: `${r.subject}, версия ${r.version}`,
      body: 'Клиент больше не откроет этот отчёт. Вернуть ссылку нельзя, но можно создать новую версию.',
      confirmText: 'Отозвать',
    })
    if (!sure) return
    setPending(true)
    const failed = 'Не удалось отозвать ссылку. Попробуйте ещё раз.'
    const result = await safeAction(revokeReport(r.id), failed)
    setPending(false)
    if (result.ok) {
      toast.success(result.message ?? 'Ссылка отозвана')
      onRevoked()
    } else toast.error(result.error ?? failed)
  }

  return (
    <li className="space-y-3 px-4 py-3">
      <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div className="min-w-0 text-sm">
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 font-semibold text-ink">
            {r.subject}, версия {r.version}
            <Badge tone={state.tone}>{state.label}</Badge>
          </p>
          {source}
          <p className="mt-1 text-xs text-ink-muted [overflow-wrap:anywhere]">
            {[
              r.period,
              r.final ? 'итоговый' : 'промежуточный',
              r.withMoney ? 'с суммами' : 'без сумм',
              `создан ${formatMoment(r.createdAt)}, ${r.createdBy}`,
              r.state === 'revoked'
                ? r.revokedBy && `отозвал(а) ${r.revokedBy}`
                : `ссылка до ${formatMoment(r.expiresAt)}`,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
        {r.state === 'live' && (
          <div className="flex shrink-0 flex-wrap gap-2">
            <Button size="sm" onClick={copy}>
              <Copy size={15} aria-hidden="true" />
              Скопировать ссылку
            </Button>
            <a
              href={r.href}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-input bg-surface px-3.5 text-[12.5px] font-bold text-ink hover:border-ink focus-ring"
            >
              <ExternalLink size={15} aria-hidden="true" />
              Открыть
            </a>
            {canEdit && (
              <Button
                size="sm"
                variant="danger"
                onClick={revoke}
                disabled={pending}
              >
                {pending ? 'Отзываем…' : 'Отозвать'}
              </Button>
            )}
          </div>
        )}
      </div>
      {manual && r.state === 'live' && (
        <label className="block space-y-1 text-xs text-ink-muted">
          Скопируйте ссылку вручную
          <Input
            readOnly
            autoFocus
            value={manual}
            onFocus={(e) => e.currentTarget.select()}
          />
        </label>
      )}
    </li>
  )
}
