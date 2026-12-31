'use client'

import { useState } from 'react'
import {
  EditAdvertiserDrawer,
  type ManagerChoices,
} from '@/components/forms/NewAdvertiser'
import { ListOrGrid } from '@/components/ui/ListOrGrid'
import { managerText, type AdvertiserKind } from '@/lib/advertisers'
import type { AdvertiserRow } from '@/lib/data/advertisers'
import { AdvertiserDetails, type BrandContract } from './AdvertiserDetails'
import { AdvertiserGrid } from './AdvertiserGrid'
import { AdvertiserTable } from './AdvertiserTable'
import type { BrandOption } from './AgencyLinks'
import { ListSearch, matches } from './ListSearch'

/** Бренды или агентства таблицей или карточками; клик открывает карточку. */
export function AdvertisersView({
  kind,
  rows,
  brands,
  today,
  contracts,
  orders,
  canEdit,
  managers,
}: {
  kind: AdvertiserKind
  rows: AdvertiserRow[]
  /** Кого можно отдать агентству. */
  brands: BrandOption[]
  today: string
  contracts: BrandContract[]
  /** Кого подставит «Заказ» — по id клиента; нет в списке — нет и кнопки. */
  orders: Record<string, string>
  canEdit: boolean
  managers: ManagerChoices
}) {
  // Бренд берём из свежих данных по id: после правки карточка обновится сама.
  const [openId, setOpenId] = useState<string | null>(null)
  const [editing, setEditing] = useState({ id: '', open: false, round: 0 })
  const edited = rows.find((a) => a.id === editing.id)
  const [query, setQuery] = useState('')
  const found = rows.filter((a) =>
    matches(query, [
      a.name,
      a.legalName,
      a.contact,
      a.email,
      managerText(a),
      ...a.accounts.map((u) => u.login),
      ...a.links.map((l) => l.name),
    ]),
  )
  const list = {
    kind,
    rows: found,
    contracts,
    orders,
    today,
    canEdit,
    managers,
    onOpen: setOpenId,
  }

  return (
    <>
      <ListSearch
        value={query}
        onChange={setQuery}
        placeholder={
          kind === 'agency'
            ? 'Агентство, бренд, контакт, менеджер или логин'
            : 'Бренд, агентство, контакт, менеджер или логин'
        }
        found={found.length}
        total={rows.length}
      />
      {found.length > 0 && (
        <ListOrGrid
          storageKey="advertisers-grid"
          table={<AdvertiserTable {...list} />}
          grid={<AdvertiserGrid {...list} />}
        />
      )}
      <AdvertiserDetails
        advertiser={rows.find((a) => a.id === openId) ?? null}
        contracts={contracts.filter((c) => c.advertiserId === openId)}
        brands={brands}
        order={openId ? orders[openId] : undefined}
        today={today}
        onClose={() => setOpenId(null)}
        onEdit={
          canEdit
            ? (id) => {
                setOpenId(null)
                setEditing((e) => ({ id, open: true, round: e.round + 1 }))
              }
            : undefined
        }
      />
      {edited && (
        <EditAdvertiserDrawer
          advertiser={edited}
          managers={managers}
          open={editing.open}
          onClose={() => setEditing((e) => ({ ...e, open: false }))}
          round={editing.round}
        />
      )}
    </>
  )
}
