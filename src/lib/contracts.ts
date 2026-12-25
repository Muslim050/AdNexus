import type { BadgeTone } from '@/components/ui/Badge'
import type { ContractStatus } from '@/db/schema'

export const CONTRACT_STATUS: Record<
  ContractStatus,
  { label: string; tone: BadgeTone }
> = {
  active: { label: 'Действует', tone: 'success' },
  completed: { label: 'Завершён', tone: 'muted' },
  terminated: { label: 'Расторгнут', tone: 'danger' },
}

/** Вторая строка договора в списке форм: чей он, кампания и статус. */
export const contractHint = (c: {
  agencyName: string | null
  campaignName: string
  status: ContractStatus
}) =>
  [
    c.agencyName && `через агентство ${c.agencyName}`,
    c.campaignName,
    c.status !== 'active' && CONTRACT_STATUS[c.status].label,
  ]
    .filter(Boolean)
    .join(' · ')
