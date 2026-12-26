import 'server-only'
import { cache } from 'react'
import { asc, count, desc, eq, sql } from 'drizzle-orm'
import { getDb } from '@/db'
import { advertisers, agencyBrands, contracts, users } from '@/db/schema'
import { requireRight } from '@/lib/auth'
import { isStaffRole, ownsClient, type Role } from '@/lib/roles'
import { ownClient } from './clientScope'

export interface AdvertiserAccount {
  id: string
  login: string
  firstName: string
  lastName: string
  email: string
  phone: string
  isActive: boolean
}

/** Связь глазами одной стороны: у агентства — бренд, у бренда — агентство. */
export interface ClientLink {
  id: string
  name: string
  startDate: string
  /** Последний день; null — действует. */
  endDate: string | null
}

/** Ответственный за клиента; его могли отключить или сменить ему роль. */
export interface ClientManager {
  id: string
  name: string
  role: Role
  isActive: boolean
}

export type AdvertiserRow = typeof advertisers.$inferSelect & {
  contractsCount: number
  /** null — не назначен. */
  manager: ClientManager | null
  /** Клиент смотрящего: видны договоры и деньги, можно менять. */
  own: boolean
  /** Бренды агентства или агентства бренда: новые сверху. */
  links: ClientLink[]
  /** Учётные записи бренда — доступ в кабинет. */
  accounts: AdvertiserAccount[]
}

/** Бренды и агентства для сотрудников. Один запрос на рендер. */
export const listAdvertisers = cache(async (): Promise<AdvertiserRow[]> => {
  const user = await requireRight('clients.read')
  const db = getDb()
  const [rows, accounts, links, managers] = await Promise.all([
    db
      .select({ advertiser: advertisers, contractsCount: count(contracts.id) })
      .from(advertisers)
      .leftJoin(contracts, eq(contracts.advertiserId, advertisers.id))
      .groupBy(advertisers.id)
      .orderBy(asc(advertisers.name)),
    db
      .select({
        advertiserId: users.advertiserId,
        id: users.id,
        login: users.login,
        firstName: users.firstName,
        lastName: users.lastName,
        email: users.email,
        phone: users.phone,
        isActive: users.isActive,
      })
      .from(users)
      .where(sql`${users.advertiserId} is not null`)
      .orderBy(asc(users.login)),
    db
      .select()
      .from(agencyBrands)
      .orderBy(desc(agencyBrands.startDate), desc(agencyBrands.createdAt)),
    db
      .selectDistinct({
        id: users.id,
        name: users.name,
        role: users.role,
        isActive: users.isActive,
      })
      .from(users)
      .innerJoin(advertisers, eq(advertisers.managerId, users.id)),
  ])
  const names = new Map(rows.map((r) => [r.advertiser.id, r.advertiser.name]))
  return rows.map((r) => ({
    ...r.advertiser,
    contractsCount: r.contractsCount,
    manager: managers.find((m) => m.id === r.advertiser.managerId) ?? null,
    own: ownsClient(user, r.advertiser.managerId, 'money.read'),
    links: links.flatMap(({ id, agencyId, brandId, startDate, endDate }) => {
      const other =
        agencyId === r.advertiser.id
          ? brandId
          : brandId === r.advertiser.id
            ? agencyId
            : null
      return other
        ? [{ id, name: names.get(other) ?? '', startDate, endDate }]
        : []
    }),
    accounts: accounts
      .filter((a) => a.advertiserId === r.advertiser.id)
      .map(({ id, login, firstName, lastName, email, phone, isActive }) => ({
        id,
        login,
        firstName,
        lastName,
        email,
        phone,
        isActive,
      })),
  }))
})

/**
 * Короткий список для форм и фильтров. Рекламодателю — только его бренд;
 * сотруднику — все, `own` — его ли это клиент.
 */
export const advertiserOptions = cache(async () => {
  const user = await requireRight('bookings.read')
  const rows = await getDb()
    .select({
      id: advertisers.id,
      kind: advertisers.kind,
      name: advertisers.name,
      legalName: advertisers.legalName,
      status: advertisers.status,
      creativeRequired: advertisers.creativeRequired,
      managerId: advertisers.managerId,
    })
    .from(advertisers)
    .where(isStaffRole(user.role) ? undefined : ownClient(advertisers.id, user))
    .orderBy(asc(advertisers.name))
  return rows.map(({ managerId, ...a }) => ({
    ...a,
    own: !isStaffRole(user.role) || ownsClient(user, managerId, 'money.read'),
  }))
})
