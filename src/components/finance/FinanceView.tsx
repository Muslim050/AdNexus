'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Coins } from 'lucide-react'
import { ListSearch, matches } from '@/components/advertisers/ListSearch'
import { Badge } from '@/components/ui/Badge'
import { BrandAvatar } from '@/components/ui/BrandAvatar'
import { EmptyState } from '@/components/ui/EmptyState'
import { cn } from '@/lib/cn'
import { formatDay } from '@/lib/dates'
import { addTotals, groupByClient, type ContractRow } from '@/lib/finance'
import { MoneyCells } from './MoneyCells'
import { MoneyTiles } from './MoneyTiles'

/** «По договорам» в «Финансах»: итоги, клиенты и их договоры. */
export function FinanceView({ rows }: { rows: ContractRow[] }) {
  const [q, setQ] = useState('')
  const [lateOnly, setLateOnly] = useState(false)
  // Поиск — среди тех, что показал переключатель: их число и видит диктор.
  const shown = lateOnly ? rows.filter((r) => r.late > 0) : rows
  const found = shown.filter((r) =>
    matches(q, [r.advertiserName, r.number, r.campaignName, r.brands]),
  )
  if (!rows.length) {
    return (
      <EmptyState
        icon={Coins}
        title="Договоров пока нет"
        description="Деньги считаются по договорам: здесь появятся суммы броней и заказов."
      />
    )
  }
  return (
    <section aria-labelledby="contracts-money-title" className="space-y-5">
      <div>
        <h2
          id="contracts-money-title"
          className="font-display text-lg font-bold text-ink"
        >
          По договорам
        </h2>
        <p className="mt-0.5 text-sm text-ink-muted">
          Заказы вместе с одиночными бронями и авансом.
        </p>
      </div>
      {/* Плитки — по тем договорам, что в списке ниже. */}
      <MoneyTiles totals={addTotals(found)} />
      <div>
        <button
          type="button"
          aria-pressed={lateOnly}
          onClick={() => setLateOnly(!lateOnly)}
          className={cn(
            'mb-3 rounded-lg border px-3 py-2 text-[13px] font-semibold transition-colors focus-ring',
            lateOnly
              ? 'border-indigo-600 bg-indigo-600 text-white'
              : 'border-line bg-surface text-ink-soft hover:text-ink',
          )}
        >
          Только просрочка
        </button>
        <ListSearch
          value={q}
          onChange={setQ}
          placeholder="Рекламодатель, агентство, договор или кампания"
          found={found.length}
          total={shown.length}
        />
        {lateOnly && !shown.length && !q && (
          <p className="bg-hatch px-4 py-10 text-center text-sm text-ink-muted">
            Просрочки нет
          </p>
        )}
        <ul className="space-y-4">
          {groupByClient(found).map((client) => (
            <li
              key={client.id ?? 'none'}
              className="rounded-xl border border-line bg-surface *:first:rounded-t-[11px]"
            >
              <div className="flex flex-col gap-3 border-b border-line bg-paper/70 px-4 py-3 xl:flex-row xl:items-center xl:justify-between">
                <h3 className="flex min-w-0 items-center gap-3 font-semibold text-ink">
                  <BrandAvatar
                    name={client.name ?? '—'}
                    logo={client.logo}
                    color={client.color}
                  />
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    {client.name ?? 'Без рекламодателя'}
                  </span>
                  {client.isAgency && <Badge tone="info">Агентство</Badge>}
                </h3>
                {client.contracts.length > 1 && (
                  <MoneyCells totals={client.totals} strong withAdvance />
                )}
              </div>
              <ul className="divide-y divide-line [&>li:last-child>*]:rounded-b-[11px]">
                {client.contracts.map((c) => (
                  <li key={c.contractId ?? 'none'}>
                    <Contract row={c} />
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}

const LAYOUT =
  'flex flex-col gap-3 px-4 py-3 xl:flex-row xl:items-center xl:justify-between'

function Contract({ row }: { row: ContractRow }) {
  if (!row.contractId) {
    return (
      <div className={LAYOUT}>
        <span className="text-sm font-semibold text-ink">
          Без договора
          <span className="block text-xs font-normal text-ink-muted">
            Оплату не внести, пока в брони не указан договор
          </span>
        </span>
        <MoneyCells totals={row} withAdvance />
      </div>
    )
  }
  return (
    <Link
      href={`/orders/finance/${row.contractId}`}
      className={`${LAYOUT} transition-colors hover:bg-indigo-50/40 focus-ring`}
    >
      <span className="min-w-0 text-sm">
        <span className="block font-semibold text-indigo-600 [overflow-wrap:anywhere]">
          Договор № {row.number}
        </span>
        <span className="block text-xs text-ink-muted [overflow-wrap:anywhere]">
          {[
            row.campaignName,
            row.brands && `бренды: ${row.brands}`,
            row.paymentDate && `оплата до ${formatDay(row.paymentDate)}`,
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
      </span>
      <MoneyCells totals={row} withAdvance />
    </Link>
  )
}
