import type { ManagerChoices } from '@/components/forms/NewAdvertiser'
import type { AdvertiserKind } from '@/lib/advertisers'
import type { AdvertiserRow } from '@/lib/data/advertisers'
import { formatMoment } from '@/lib/dates'
import { CardItem } from './CardItem'
import type { BrandContract } from './AdvertiserDetails'
import {
  Access,
  Brand,
  Contract,
  Edit,
  Manager,
  Order,
  activeLinks,
  opensCard,
} from './parts'

/** Бренды карточками: те же данные и действия, что в таблице. */
export function AdvertiserGrid({
  kind,
  rows,
  contracts,
  orders,
  today,
  canEdit,
  managers,
  onOpen,
}: {
  kind: AdvertiserKind
  rows: AdvertiserRow[]
  contracts: BrandContract[]
  orders: Record<string, string>
  today: string
  canEdit: boolean
  managers: ManagerChoices
  onOpen: (id: string) => void
}) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5 md:grid-cols-2 xl:grid-cols-3">
      {rows.map((a) => (
        <article
          key={a.id}
          onClick={(e) => opensCard(e) && onOpen(a.id)}
          className="flex min-w-0 cursor-pointer flex-col rounded-xl border border-line bg-surface transition-colors hover:border-indigo-500"
        >
          <div className="border-b border-line p-4">
            <Brand advertiser={a} large onOpen={() => onOpen(a.id)} />
          </div>

          <dl className="grid flex-1 grid-cols-2 content-start gap-x-4 gap-y-3.5 p-4">
            {kind === 'agency' && (
              <CardItem label="Ведёт бренды" wide>
                {activeLinks(a, today) || '—'}
              </CardItem>
            )}
            <CardItem label="Юр. лицо">{a.legalName || '—'}</CardItem>
            <CardItem label="Контакт">
              {a.contact || '—'}
              {a.email && (
                <span className="block text-xs text-ink-muted">{a.email}</span>
              )}
            </CardItem>
            <CardItem label="Договор">
              <Contract advertiser={a} contracts={contracts} today={today} />
            </CardItem>
            <CardItem label="Добавлен">{formatMoment(a.createdAt)}</CardItem>
            <CardItem label="Ответственный" wide>
              <Manager advertiser={a} />
            </CardItem>
            <CardItem label="Доступ в кабинет" wide>
              <Access advertiser={a} canEdit={canEdit && a.own} />
            </CardItem>
          </dl>

          {((canEdit && a.own) || orders[a.id]) && (
            <div className="flex justify-end gap-1 border-t border-line px-3 py-2">
              {canEdit && a.own && <Edit advertiser={a} managers={managers} />}
              <Order advertiser={a} client={orders[a.id]} />
            </div>
          )}
        </article>
      ))}
    </div>
  )
}
