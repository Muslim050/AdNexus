import type { MouseEvent, ReactNode } from 'react'
import {
  AdvertiserAccount,
  NewAdvertiserAccess,
} from '@/components/forms/AdvertiserAccess'
import {
  EditAdvertiser,
  type ManagerChoices,
} from '@/components/forms/NewAdvertiser'
import { OrderLink } from '@/components/orders/NewOrderLink'
import { Badge } from '@/components/ui/Badge'
import { BrandAvatar } from '@/components/ui/BrandAvatar'
import { ADVERTISER_STATUS, managerText } from '@/lib/advertisers'
import { linkActive } from '@/lib/agencies'
import { cn } from '@/lib/cn'
import { CONTRACT_STATUS } from '@/lib/contracts'
import type { AdvertiserRow } from '@/lib/data/advertisers'
import { mainContract, orderHref } from '@/lib/orderLinks'
import type { BrandContract } from './AdvertiserDetails'

/** Логотип, название и статус бренда. */
export function Brand({
  advertiser: a,
  large,
  onOpen,
}: {
  advertiser: AdvertiserRow
  large?: boolean
  onOpen: () => void
}) {
  return (
    <span className="flex min-w-0 items-center gap-3">
      <BrandAvatar
        name={a.name}
        logo={a.logo}
        color={a.color}
        size={large ? 'lg' : 'md'}
      />
      <span className="min-w-0">
        {/* Кнопка — чтобы карточка открывалась и с клавиатуры. */}
        <button
          type="button"
          onClick={onOpen}
          className={cn(
            'block text-left text-ink underline-offset-2 hover:underline focus-ring',
            large
              ? 'font-display text-[17px] font-bold leading-snug [overflow-wrap:anywhere]'
              : 'font-semibold',
          )}
        >
          {a.name}
        </button>
        <span className="mt-1 flex flex-wrap gap-1.5">
          <Badge tone={ADVERTISER_STATUS[a.status].tone} dot>
            {ADVERTISER_STATUS[a.status].label}
          </Badge>
          {a.creativeRequired && <Badge tone="warning">Ролик обязателен</Badge>}
        </span>
      </span>
    </span>
  )
}

/** С кем клиент связан сегодня, через запятую. */
export const activeLinks = (a: AdvertiserRow, today: string) =>
  a.links
    .filter((l) => linkActive(l, today))
    .map((l) => l.name)
    .join(', ')

/** Договор клиента: номер и статус, остальные — числом. */
export function Contract({
  advertiser: a,
  contracts,
  today,
}: {
  advertiser: AdvertiserRow
  /** Договоры всех клиентов, новые сверху. */
  contracts: BrandContract[]
  today: string
}) {
  // Чужому менеджеру номеров не показываем, только сколько их.
  if (!a.own) return a.contractsCount ? `Договоров: ${a.contractsCount}` : '—'
  const own = contracts.filter((c) => c.advertiserId === a.id)
  const main = mainContract(own)
  if (!main) {
    const agencies = a.kind === 'brand' && activeLinks(a, today)
    return agencies ? (
      `через агентство ${agencies}`
    ) : (
      <span className="text-warning">Нет договора</span>
    )
  }
  return (
    <span className="block">
      <span className="block font-mono text-[13px] font-semibold text-ink [overflow-wrap:anywhere]">
        № {main.number}
      </span>
      <span className="mt-1 flex flex-wrap items-center gap-1.5">
        <Badge tone={CONTRACT_STATUS[main.status].tone} dot>
          {CONTRACT_STATUS[main.status].label}
        </Badge>
        {own.length > 1 && (
          <span className="text-xs text-ink-muted">ещё {own.length - 1}</span>
        )}
      </span>
    </span>
  )
}

/** «Заказ» с этим клиентом; `client` нет — заказ ему сейчас не оформить. */
export const Order = ({
  advertiser: a,
  client,
  onClick,
}: {
  advertiser: AdvertiserRow
  client?: string
  onClick?: () => void
}) =>
  client ? (
    <OrderLink
      href={orderHref({ client })}
      label={`Заказ: ${a.name}`}
      onClick={onClick}
    >
      Заказ
    </OrderLink>
  ) : null

/** Учётные записи клиента и выдача новой. */
export function Access({
  advertiser: a,
  canEdit,
}: {
  advertiser: AdvertiserRow
  canEdit: boolean
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {a.accounts.map((account) => (
        <AdvertiserAccount
          key={account.id}
          account={account}
          advertiserName={a.name}
          canEdit={canEdit}
        />
      ))}
      {canEdit && (
        <NewAdvertiserAccess
          advertiserId={a.id}
          advertiserName={a.name}
          receiver={a.kind === 'agency' ? 'агентству' : 'рекламодателю'}
        />
      )}
      {!canEdit && a.accounts.length === 0 && '—'}
    </div>
  )
}

/** Ответственный менеджер; не назначен или отключён — заметно. */
export function Manager({ advertiser: a }: { advertiser: AdvertiserRow }) {
  const text = managerText(a)
  return (
    <span className={cn(text !== a.manager?.name && 'text-warning')}>
      {text}
    </span>
  )
}

export function Edit({
  advertiser,
  managers,
}: {
  advertiser: AdvertiserRow
  managers: ManagerChoices
}) {
  return <EditAdvertiser advertiser={advertiser} managers={managers} />
}

/** Номер договора кнопкой — чтобы карточка открывалась и с клавиатуры. */
export function ContractNumber({
  onOpen,
  children,
}: {
  onOpen: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="text-left underline-offset-2 hover:underline focus-ring"
    >
      {children}
    </button>
  )
}

/**
 * Клик по карточке или строке. Кнопки и ссылки внутри работают сами, а клики
 * из окон, открытых из неё, приходят сюда через портал — их не считаем.
 */
export function opensCard(e: MouseEvent<HTMLElement>) {
  const target = e.target as Element
  return (
    e.currentTarget.contains(target) &&
    !target.closest('button, a') &&
    !window.getSelection()?.toString()
  )
}
