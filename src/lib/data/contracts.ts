import 'server-only'
import { cache } from 'react'
import { asc, desc, eq, sql } from 'drizzle-orm'
import { getDb } from '@/db'
import { advertisers, agencyBrands, contracts } from '@/db/schema'
import { linkActive } from '@/lib/agencies'
import { requireRight } from '@/lib/auth'
import { isStaffRole } from '@/lib/roles'
import { todayTashkent } from '@/lib/week'
import { visibleContracts } from './clientScope'

/** Договоры, которые сотрудник видит. Один запрос на рендер. */
export const listContracts = cache(async () => {
  const user = await requireRight('clients.read')
  return getDb()
    .select({
      contract: contracts,
      advertiserKind: advertisers.kind,
      advertiserName: advertisers.name,
      advertiserLogo: advertisers.logo,
      advertiserColor: advertisers.color,
    })
    .from(contracts)
    .innerJoin(advertisers, eq(advertisers.id, contracts.advertiserId))
    .where(visibleContracts(user))
    .orderBy(desc(contracts.createdAt))
})

/**
 * Договоры для форм заказа и брони: из договора подставляются номер,
 * кампания, скидка, срок и файл. Менеджеру — только договоры его клиентов,
 * рекламодателю — его собственные.
 * У договора агентства — ещё и бренды, которые по нему размещают: `brandIds` —
 * сегодня, `ledBrandIds` — за всё время, для фильтров по прошлому.
 */
export async function contractOptions() {
  const user = await requireRight('bookings.read')
  const db = getDb()
  const query = db
    .select({
      id: contracts.id,
      advertiserId: contracts.advertiserId,
      number: contracts.number,
      campaignName: contracts.campaignName,
      startDate: contracts.startDate,
      endDate: contracts.endDate,
      paymentDate: contracts.paymentDate,
      status: contracts.status,
      discount: contracts.discount,
      file: contracts.file,
      agencyName: sql<
        string | null
      >`case when ${advertisers.kind} = 'agency' then ${advertisers.name} end`,
      clientStatus: advertisers.status,
    })
    .from(contracts)
    .innerJoin(advertisers, eq(advertisers.id, contracts.advertiserId))
    .where(visibleContracts(user))
    .orderBy(asc(contracts.number))
  // Кого ведёт агентство, клиенту не говорим: форм с выбором у него нет.
  const [rows, links] = await Promise.all([
    query,
    isStaffRole(user.role) ? db.select().from(agencyBrands) : [],
  ])

  const today = todayTashkent()
  return rows.map(({ clientStatus, ...contract }) => {
    const own = links.filter((l) => l.agencyId === contract.advertiserId)
    const brands = (list: typeof own) => [
      ...new Set(list.map((l) => l.brandId)),
    ]
    return {
      ...contract,
      // Отключённое агентство новых заказов не получает — как в checkParties.
      brandIds:
        clientStatus === 'active'
          ? brands(own.filter((l) => linkActive(l, today)))
          : [],
      ledBrandIds: brands(own),
    }
  })
}

export type ContractRow = Awaited<ReturnType<typeof listContracts>>[number]

export type ContractOption = Awaited<ReturnType<typeof contractOptions>>[number]
