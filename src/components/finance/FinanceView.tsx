'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Coins } from 'lucide-react'
import { ListSearch, matches } from '@/components/advertisers/ListSearch'
import { BrandAvatar } from '@/components/ui/BrandAvatar'
import { EmptyState } from '@/components/ui/EmptyState'
import { formatDay } from '@/lib/dates'
import { addTotals, groupByClient, type ContractRow } from '@/lib/finance'
import { MoneyCells } from './MoneyCells'
import { MoneyTiles } from './MoneyTiles'

/** Вкладка «Финансы»: итоги, клиенты и их договоры. */
export function FinanceView({ rows }: { rows: ContractRow[] }) {
  const [q, setQ] = useState('')
  const found = rows.filter((r) =>
    matches(q, [r.advertiserName, r.number, r.campaignName]),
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
    <div className="space-y-5">
      {/* Плитки — по тем договорам, что в списке ниже. */}
      <MoneyTiles totals={addTotals(found)} />
      <div>
        <ListSearch
          value={q}
          onChange={setQ}
          placeholder="Рекламодатель, номер договора или кампания"
          found={found.length}
          total={rows.length}
        />
        <ul className="space-y-4">
          {groupByClient(found).map((client) => (
            <li
              key={client.id ?? 'none'}
              className="border border-line bg-surface"
            >
              <div className="flex flex-col gap-3 border-b border-line bg-paper/70 px-4 py-3 lg:flex-row lg:items-center lg:justify-between">
                <h2 className="flex min-w-0 items-center gap-3 font-semibold text-ink">
                  <BrandAvatar
                    name={client.name ?? '—'}
                    logo={client.logo}
                    color={client.color}
                  />
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    {client.name ?? 'Без рекламодателя'}
                  </span>
                </h2>
                {client.contracts.length > 1 && (
                  <MoneyCells totals={client.totals} strong withAdvance />
                )}
              </div>
              <ul className="divide-y divide-line">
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
    </div>
  )
}

const LAYOUT =
  'flex flex-col gap-3 px-4 py-3 lg:flex-row lg:items-center lg:justify-between'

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
