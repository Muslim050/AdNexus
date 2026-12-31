import { Table, Td, Th, Tr } from '@/components/ui/Table'
import type { ManagerChoices } from '@/components/forms/NewAdvertiser'
import type { AdvertiserKind } from '@/lib/advertisers'
import type { AdvertiserRow } from '@/lib/data/advertisers'
import { formatMoment } from '@/lib/dates'
import { Access, Brand, Edit, Manager, activeLinks, opensCard } from './parts'

export function AdvertiserTable({
  kind,
  rows,
  today,
  canEdit,
  managers,
  onOpen,
}: {
  kind: AdvertiserKind
  rows: AdvertiserRow[]
  today: string
  canEdit: boolean
  managers: ManagerChoices
  onOpen: (id: string) => void
}) {
  return (
    <Table>
      <thead>
        <tr>
          {/* На ноутбуке № и дата уступают место: дата есть в карточке. */}
          <Th className="w-px max-xl:hidden">№</Th>
          <Th>{kind === 'agency' ? 'Агентство' : 'Бренд'}</Th>
          {kind === 'agency' && <Th>Ведёт бренды</Th>}
          <Th>Юр. лицо</Th>
          <Th>Контакт</Th>
          <Th>Ответственный</Th>
          <Th className="text-right">Договоров</Th>
          <Th>Доступ в кабинет</Th>
          <Th className="max-xl:hidden">Добавлен</Th>
          {/* Прилипает к краю: на ноутбуке таблица шире страницы. */}
          {canEdit && (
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
            <Td className="text-right tnum">{a.contractsCount}</Td>
            <Td className="whitespace-nowrap">
              <Access advertiser={a} canEdit={canEdit && a.own} />
            </Td>
            <Td className="tnum max-xl:hidden">{formatMoment(a.createdAt)}</Td>
            {canEdit && (
              <Td className="sm:sticky right-0 bg-surface shadow-[inset_1px_0_0_var(--color-line)] group-hover:bg-[color-mix(in_srgb,var(--color-indigo-50)_40%,var(--color-surface))]">
                {a.own && <Edit advertiser={a} managers={managers} />}
              </Td>
            )}
          </Tr>
        ))}
      </tbody>
    </Table>
  )
}
