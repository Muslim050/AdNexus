'use server'

import { revalidatePath } from 'next/cache'
import { and, eq, gte, isNull, sql } from 'drizzle-orm'
import { getDb } from '@/db'
import { publicationPermits } from '@/db/schema'
import { requireRight } from '@/lib/auth'
import { lockContract } from '@/lib/data/payments'
import { formatDay } from '@/lib/dates'
import { text, type FormState } from '@/lib/forms'
import { isUuid } from '@/lib/packages'
import { isIsoDate, todayTashkent } from '@/lib/week'

function refresh() {
  revalidatePath('/today')
  revalidatePath('/facts')
  revalidatePath('/facts/list')
  revalidatePath('/calendar')
  revalidatePath('/orders')
  revalidatePath('/orders/plans')
  revalidatePath('/orders/plans/[id]', 'page')
  revalidatePath('/orders/finance')
  revalidatePath('/orders/finance/[contractId]', 'page')
}

/**
 * Разрешить выпускать публикации договора при просрочке — по плановый день
 * `until` включительно. Новое разрешение заменяет действующее; повтор той же
 * отправки ничего не меняет.
 */
export async function grantPermit(
  _prev: FormState,
  fd: FormData,
): Promise<FormState> {
  const user = await requireRight('clearance.grant')
  const contractId = text(fd, 'contractId', 36)
  const requestKey = text(fd, 'requestKey', 36)
  const untilDate = text(fd, 'until', 10)
  const reason = text(fd, 'reason', 500)
  if (!isUuid(requestKey)) {
    return { error: 'Форма устарела — закройте её и откройте заново' }
  }
  if (!isUuid(contractId)) return { error: 'Договор не найден' }
  const today = todayTashkent()
  const errors: Record<string, string> = {}
  if (!isIsoDate(untilDate)) errors.until = 'Укажите дату'
  else if (untilDate < today) errors.until = 'Этот день уже прошёл'
  if (!reason) errors.reason = 'Напишите, почему разрешаете'
  if (Object.keys(errors).length) return { errors }

  const db = getDb()
  // Повтор ждёт первую отправку на строке договора и видит уже её запись.
  const fresh = sql`not exists (select 1 from publication_permits r where r.request_key = ${requestKey}::uuid)`
  const [, , { rowCount }, saved] = await db.batch([
    lockContract(contractId),
    db
      .update(publicationPermits)
      .set({ revokedAt: sql`now()`, revokedBy: user.name })
      .where(
        and(
          eq(publicationPermits.contractId, contractId),
          isNull(publicationPermits.revokedAt),
          // Кончившееся само заменять незачем: в истории оно не отозвано.
          gte(publicationPermits.untilDate, today),
          fresh,
        ),
      ),
    db.execute(sql`
      insert into publication_permits (contract_id, until_date, reason, request_key, created_by)
      select k.id, ${untilDate}::date, ${reason}, ${requestKey}::uuid, ${user.name}
      from contracts k where k.id = ${contractId}::uuid and ${fresh}`),
    db
      .select({ untilDate: publicationPermits.untilDate })
      .from(publicationPermits)
      .where(
        and(
          eq(publicationPermits.requestKey, requestKey),
          eq(publicationPermits.contractId, contractId),
        ),
      ),
  ])
  refresh()
  if (!saved.length) return { error: 'Договор не найден' }
  const until = formatDay(saved[0].untilDate)
  return {
    ok: true,
    message: rowCount
      ? `Выход разрешён до ${until}`
      : `Разрешение до ${until} уже выдано прошлой отправкой. Правки, внесённые после неё, не вошли`,
  }
}

/** Отозвать разрешение: уже вышедших публикаций это не касается. */
export async function revokePermit(id: string): Promise<FormState> {
  const user = await requireRight('clearance.grant')
  const gone = { error: 'Разрешение уже отозвано или заменено новым' }
  if (!isUuid(id)) return gone
  const db = getDb()
  const [, revoked] = await db.batch([
    lockContract(
      sql`(select r.contract_id from publication_permits r where r.id = ${id}::uuid)`,
    ),
    db
      .update(publicationPermits)
      .set({ revokedAt: sql`now()`, revokedBy: user.name })
      .where(
        and(
          eq(publicationPermits.id, id),
          isNull(publicationPermits.revokedAt),
        ),
      )
      .returning({ id: publicationPermits.id }),
  ])
  refresh()
  return revoked.length ? { ok: true, message: 'Разрешение отозвано' } : gone
}
