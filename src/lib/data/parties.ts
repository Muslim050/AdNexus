import 'server-only'
import { and, eq, inArray } from 'drizzle-orm'
import { getDb } from '@/db'
import { advertisers, agencyBrands, contracts, users } from '@/db/schema'
import { contractFits } from '@/lib/agencies'
import {
  LEADS,
  isStaffRole,
  ownsClient,
  type Right,
  type SessionUser,
} from '@/lib/roles'
import { NOT_YOUR_CLIENT } from '@/lib/visibility'
import { todayTashkent } from '@/lib/week'

/** Может вести брони и клиентов: включён и вправе их менять. */
export async function leadsBookings(id: string) {
  const [row] = await getDb()
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        eq(users.id, id),
        eq(users.isActive, true),
        inArray(users.role, LEADS),
      ),
    )
    .limit(1)
  return !!row
}

/**
 * Менеджер, договор и рекламодатель брони или заказа: договор — этого бренда
 * или агентства, которое его сегодня ведёт, менеджер ведёт брони, никто не
 * отключён. Менеджеру — только договоры его клиентов. При правке (`current`)
 * прежних менеджера, бренд и договор заново не проверяем: их могли отключить, а
 * агентство — перестать вести бренд.
 */
export async function checkParties(
  next: { managerId: string | null; advertiserId: string; contractId: string },
  current:
    | {
        managerId: string | null
        advertiserId: string | null
        contractId: string | null
      }
    | null
    | undefined,
  user: SessionUser,
  right: Right,
) {
  // Договоры агентств рекламодателю недоступны и не называются.
  const ownContractOnly = !isStaffRole(user.role)
  const db = getDb()
  const [managerOk, [found], [brand], links] = await Promise.all([
    next.managerId && next.managerId !== current?.managerId
      ? leadsBookings(next.managerId)
      : Promise.resolve(true),
    db
      .select({
        id: contracts.id,
        discount: contracts.discount,
        status: contracts.status,
        startDate: contracts.startDate,
        endDate: contracts.endDate,
        advertiserId: contracts.advertiserId,
        clientKind: advertisers.kind,
        clientStatus: advertisers.status,
        clientManagerId: advertisers.managerId,
      })
      .from(contracts)
      .innerJoin(advertisers, eq(advertisers.id, contracts.advertiserId))
      .where(eq(contracts.id, next.contractId))
      .limit(1),
    db
      .select({
        kind: advertisers.kind,
        status: advertisers.status,
        creativeRequired: advertisers.creativeRequired,
      })
      .from(advertisers)
      .where(eq(advertisers.id, next.advertiserId))
      .limit(1),
    db
      .select()
      .from(agencyBrands)
      .where(eq(agencyBrands.brandId, next.advertiserId)),
  ])

  const errors: Record<string, string> = {}
  if (!managerOk) errors.managerId = 'Менеджер не найден'
  const kept =
    !!current &&
    current.advertiserId === next.advertiserId &&
    current.contractId === next.contractId
  const viaAgency = !!found && found.advertiserId !== next.advertiserId
  const contract =
    found &&
    (ownContractOnly
      ? !viaAgency
      : kept || contractFits(next.advertiserId, found, links, todayTashkent()))
      ? found
      : undefined
  if (
    found &&
    !ownContractOnly &&
    !ownsClient(user, found.clientManagerId, right)
  ) {
    // Цена считается со скидкой договора — по чужому её не узнать.
    errors.contractId = NOT_YOUR_CLIENT
  } else if (!contract) {
    errors.contractId =
      found?.clientKind === 'agency' && !ownContractOnly
        ? 'Агентство этого договора сейчас не ведёт этот бренд'
        : 'Договор не найден у этого рекламодателя'
  } else if (viaAgency && !kept && contract.clientStatus === 'paused') {
    errors.contractId = 'Агентство отключено'
  }
  // Агентство размещает бренды, а само брендом не бывает.
  if (brand?.kind === 'agency') {
    errors.advertiserId = 'Это агентство — выберите бренд, который оно ведёт'
  }
  // Отключённый бренд новых броней не получает, старые править можно.
  if (
    brand?.status === 'paused' &&
    next.advertiserId !== current?.advertiserId
  ) {
    errors.advertiserId = 'Рекламодатель отключён'
  }
  return contract && !Object.keys(errors).length
    ? {
        ok: true as const,
        contract,
        creativeRequired: !!brand?.creativeRequired,
      }
    : { ok: false as const, errors }
}
