import 'server-only'
import { and, eq, inArray } from 'drizzle-orm'
import { getDb } from '@/db'
import { advertisers, contracts, users } from '@/db/schema'
import { EDITORS } from '@/lib/roles'

/**
 * Менеджер, договор и рекламодатель брони или заказа: договор — у этого
 * бренда, менеджер ведёт брони, бренд не отключён. При правке (`current`)
 * прежних менеджера и бренд заново не проверяем: их могли отключить.
 */
export async function checkParties(
  next: { managerId: string | null; advertiserId: string; contractId: string },
  current?: { managerId: string | null; advertiserId: string | null },
) {
  const db = getDb()
  const [managerOk, [contract], [brand]] = await Promise.all([
    next.managerId && next.managerId !== current?.managerId
      ? db
          .select({ id: users.id })
          .from(users)
          .where(
            and(
              eq(users.id, next.managerId),
              eq(users.isActive, true),
              inArray(users.role, EDITORS),
            ),
          )
          .limit(1)
          .then((r) => r.length > 0)
      : Promise.resolve(true),
    db
      .select({
        id: contracts.id,
        discount: contracts.discount,
        status: contracts.status,
        startDate: contracts.startDate,
        endDate: contracts.endDate,
      })
      .from(contracts)
      .where(
        and(
          eq(contracts.id, next.contractId),
          eq(contracts.advertiserId, next.advertiserId),
        ),
      )
      .limit(1),
    db
      .select({
        status: advertisers.status,
        creativeRequired: advertisers.creativeRequired,
      })
      .from(advertisers)
      .where(eq(advertisers.id, next.advertiserId))
      .limit(1),
  ])

  const errors: Record<string, string> = {}
  if (!managerOk) errors.managerId = 'Менеджер не найден'
  if (!contract) errors.contractId = 'Договор не найден у этого рекламодателя'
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
