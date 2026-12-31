'use client'

import { useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import Link from 'next/link'
import { ArrowLeft, Wallet } from 'lucide-react'
import { addContractPayment } from '@/app/actions/payments'
import { PageHeader } from '@/components/PageHeader'
import { ContractClearance } from '@/components/clearance/ContractClearance'
import { CostsBlock } from '@/components/costs/CostsBlock'
import { SlotDetails } from '@/components/calendar/SlotDetails'
import { DocumentsBlock } from '@/components/documents/DocumentsBlock'
import { shortDay } from '@/components/orders/shortDay'
import { PaymentForm } from '@/components/payments/PaymentForm'
import { PaymentParts, RemovalHint } from '@/components/payments/PaymentParts'
import { PaymentRow } from '@/components/payments/PaymentRow'
import { ReportsBlock } from '@/components/reports/ReportsBlock'
import { Button } from '@/components/ui/Button'
import type { ReportRow } from '@/lib/data/clientReports'
import type { CostRow } from '@/lib/data/costs'
import type { DocumentRow } from '@/lib/data/documents'
import type { ContractFinance } from '@/lib/data/finance'
import { formatDay } from '@/lib/dates'
import { can, type Role } from '@/lib/roles'
import { MoneyCells } from './MoneyCells'
import { MoneyTiles } from './MoneyTiles'

const ROW =
  'flex w-full flex-col gap-3 px-4 py-3 text-left transition-colors hover:bg-indigo-50/40 focus-ring xl:flex-row xl:items-center xl:justify-between'

/** Страница договора: за что начислено, что оплачено и куда ушли деньги. */
export function ContractFinanceView({
  finance: f,
  reports,
  costs,
  documents,
  role,
}: {
  finance: ContractFinance
  /** null — рекламодателю раздел не показываем. */
  reports: ReportRow[] | null
  /** null — затраты этой роли не показываем. */
  costs: CostRow[] | null
  /** null — документы этой роли не показываем. */
  documents: DocumentRow[] | null
  role: Role
}) {
  const canPay = can({ role }, 'payments.write')
  const canRemove = can({ role }, 'payments.remove')
  const [openedId, setOpenedId] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  const close = () => {
    flushSync(() => setAdding(false))
    addButton.current?.focus()
  }

  return (
    <>
      <Link
        href="/orders/finance"
        className="mb-3 inline-flex items-center gap-1.5 text-[13px] font-semibold text-ink-soft hover:text-ink focus-ring"
      >
        <ArrowLeft size={15} aria-hidden="true" />
        Все договоры
      </Link>
      <PageHeader
        title={`Договор № ${f.number}`}
        subtitle={[
          f.isAgency ? `Агентство ${f.advertiserName}` : f.advertiserName,
          f.campaignName,
          f.paymentDate && `оплата до ${formatDay(f.paymentDate)}`,
        ]
          .filter(Boolean)
          .join(' · ')}
      />
      <div className="space-y-6">
        <MoneyTiles totals={f.totals} />

        {f.clearance && (
          <ContractClearance
            key={f.id}
            contractId={f.id}
            clearance={f.clearance}
            canGrant={can({ role }, 'clearance.grant')}
          />
        )}

        <Section title={`Заказы: ${f.orders.length}`}>
          {f.orders.length === 0 ? (
            <Empty>Заказов по договору нет</Empty>
          ) : (
            <ul className="divide-y divide-line rounded-xl border border-line bg-surface [&>li:first-child>*]:rounded-t-[11px] [&>li:last-child>*]:rounded-b-[11px]">
              {f.orders.map((o) => (
                <li key={o.id}>
                  <Link href={`/orders/plans/${o.id}`} className={ROW}>
                    <Name
                      title={`Заказ № ${o.number}`}
                      note={[
                        ...(f.isAgency ? [o.brand] : []),
                        o.campaignName,
                        o.paymentDue
                          ? `оплатить до ${formatDay(o.paymentDue)}`
                          : 'срок оплаты не задан',
                      ].join(' · ')}
                    />
                    <MoneyCells totals={o} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title={`Одиночные брони: ${f.slots.length}`}>
          {f.slots.length === 0 ? (
            <Empty>Одиночных броней по договору нет</Empty>
          ) : (
            <ul className="divide-y divide-line rounded-xl border border-line bg-surface [&>li:first-child>*]:rounded-t-[11px] [&>li:last-child>*]:rounded-b-[11px]">
              {f.slots.map((slot) => (
                <li key={slot.id}>
                  <button
                    type="button"
                    className={ROW}
                    onClick={() => setOpenedId(slot.id)}
                  >
                    <Name
                      title={`${shortDay(slot.date)} · ${slot.time}`}
                      note={[
                        f.isAgency && slot.advertiserName,
                        slot.formatName,
                        slot.campaignName,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    />
                    <MoneyCells totals={slot.totals} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2
              ref={heading}
              tabIndex={-1}
              className="font-display text-lg font-bold text-ink outline-none"
            >
              Поступления: {f.payments.length}
            </h2>
            {canPay && !adding && (
              <Button
                ref={addButton}
                size="sm"
                variant="secondary"
                onClick={() => setAdding(true)}
              >
                <Wallet size={15} />
                Внести оплату
              </Button>
            )}
          </div>
          {canPay && adding && (
            <PaymentForm
              action={addContractPayment}
              target={{ contractId: f.id }}
              title="Оплата по договору"
              note="Ляжет авансом: зачесть его можно в карточке заказа или брони."
              onDone={close}
            />
          )}
          {f.payments.length === 0 ? (
            <Empty>Поступлений пока нет</Empty>
          ) : (
            <ol className="divide-y divide-line rounded-xl border border-line bg-surface">
              {f.payments.map((p, i) => (
                <PaymentRow
                  key={p.id}
                  index={i + 1}
                  whole={p}
                  amount={p.amount}
                  payment={p}
                  canDelete={canRemove}
                  onDeleted={() => heading.current?.focus()}
                >
                  <PaymentParts
                    payment={p}
                    canEdit={canRemove}
                    onReturned={() => heading.current?.focus()}
                  />
                </PaymentRow>
              ))}
            </ol>
          )}
          {canPay && !canRemove && f.payments.length > 0 && <RemovalHint />}
        </section>

        {costs && f.orders.length > 0 && (
          <CostsBlock costs={costs} orders={f.orders} role={role} />
        )}

        {documents && <DocumentsBlock documents={documents} role={role} />}

        {reports && (
          <ReportsBlock
            target={{ contractId: f.id }}
            reports={reports}
            canEdit={can({ role }, 'reports.write')}
          />
        )}
      </div>

      <SlotDetails
        slot={f.slots.find((s) => s.id === openedId) ?? null}
        role={role}
        onClose={() => setOpenedId(null)}
      />
    </>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="font-display text-lg font-bold text-ink">{title}</h2>
      {children}
    </section>
  )
}

const Empty = ({ children }: { children: ReactNode }) => (
  <p className="bg-hatch px-4 py-5 text-center text-sm text-ink-muted">
    {children}
  </p>
)

const Name = ({ title, note }: { title: string; note: string }) => (
  <span className="min-w-0 text-sm">
    <span className="block font-semibold text-ink">{title}</span>
    <span className="block text-xs text-ink-muted [overflow-wrap:anywhere]">
      {note}
    </span>
  </span>
)
