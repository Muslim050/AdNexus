import { Table, Td, Th, Tr } from '@/components/ui/Table'
import type { ManagerChoices } from '@/components/forms/NewAdvertiser'
import type { AdvertiserKind } from '@/lib/advertisers'
import type { AdvertiserRow } from '@/lib/data/advertisers'
import { formatMoment } from '@/lib/dates'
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

export function AdvertiserTable({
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
  const hasActions = canEdit || Object.keys(orders).length > 0
  return (
    <Table>
      <thead>
        <tr>
          {/* На ноутбуке № и дата уступают место: дата есть в карточке. */}
          <Th className="w-px max-xl:hidden">№</Th>
          <Th>{kind === 'agency' ? 'Агентство' : 'Бренд'}</Th>
          {kind === 'agency' && <Th>Ведёт бренды</Th>}
          <Th>Договор</Th>
          <Th>Юр. лицо</Th>
          <Th>Контакт</Th>
          <Th>Ответственный</Th>
          <Th>Доступ в кабинет</Th>
          <Th className="max-xl:hidden">Добавлен</Th>
          {/* Прилипает к краю: на ноутбуке таблица шире страницы. */}
          {hasActions && (
            <Th className="sm:sticky right-0 bg-paper shadow-[inset_1px_0_0_var(--color-line)]">
              Действия
            </Th>
          )}
        </tr>
      </thead>
      <tbody>
        {rows.map((a, i) => (
          <Tr
            key={a.id}
            onClick={(e) => opensCard(e) && onOpen(a.id)}
            className="group cursor-pointer"
          >
            <Td className="font-mono text-xs text-ink-muted tnum max-xl:hidden">
              {i + 1}
            </Td>
            <Td>
              <Brand advertiser={a} onOpen={() => onOpen(a.id)} />
            </Td>
            {kind === 'agency' && (
              <Td className="max-w-[220px]">{activeLinks(a, today) || '—'}</Td>
            )}
            <Td>
              <Contract advertiser={a} contracts={contracts} today={today} />
            </Td>
            <Td>{a.legalName || '—'}</Td>
            <Td className="whitespace-nowrap">
              {a.contact || '—'}
              {a.email && (
                <span className="block text-xs text-ink-muted">{a.email}</span>
              )}
            </Td>
            <Td>
              <Manager advertiser={a} />
            </Td>
            <Td className="whitespace-nowrap">
              <Access advertiser={a} canEdit={canEdit && a.own} />
            </Td>
            <Td className="tnum max-xl:hidden">{formatMoment(a.createdAt)}</Td>
            {hasActions && (
              <Td className="sm:sticky right-0 bg-surface shadow-[inset_1px_0_0_var(--color-line)] group-hover:bg-[color-mix(in_srgb,var(--color-indigo-50)_40%,var(--color-surface))]">
                <span className="flex items-center gap-1">
                  <Order advertiser={a} client={orders[a.id]} />
                  {canEdit && a.own && (
                    <Edit advertiser={a} managers={managers} />
                  )}
                </span>
              </Td>
            )}
          </Tr>
        ))}
      </tbody>
    </Table>
  )
}
