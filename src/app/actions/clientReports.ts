'use server'

import { revalidatePath } from 'next/cache'
import { and, eq, isNull, sql } from 'drizzle-orm'
import { getDb } from '@/db'
import {
  REPORT_REQUEST_INDEX,
  advertisers,
  clientReports,
  contracts,
  orders,
} from '@/db/schema'
import { requireRole } from '@/lib/auth'
import { MAX_REPORT_ROWS, REPORT_DAYS, buildReport } from '@/lib/clientReport'
import { reportSource } from '@/lib/data/clientReports'
import { lockContract } from '@/lib/data/payments'
import {
  isForeignKeyViolation,
  isUniqueViolation,
  text,
  type FormState,
} from '@/lib/forms'
import { isUuid } from '@/lib/packages'
import { EDITORS } from '@/lib/roles'
import { isIsoDate } from '@/lib/week'

const TARGET_GONE = 'Договор или заказ не найден — обновите страницу'

function refresh() {
  revalidatePath('/orders/plans/[id]', 'page')
  revalidatePath('/orders/finance/[contractId]', 'page')
}

const CREATED: FormState = { ok: true, message: 'Отчёт создан' }

/** Отчёт с этим ключом формы уже есть: ответ потерялся, а запись дошла. */
async function repeated(requestKey: string) {
  const [found] = await getDb()
    .select({ id: clientReports.id })
    .from(clientReports)
    .where(eq(clientReports.requestKey, requestKey))
  return !!found
}

/** Снимок данных для клиента: по заказу или по договору за период. */
export async function createReport(
  _prev: FormState,
  fd: FormData,
): Promise<FormState> {
  const user = await requireRole(EDITORS)
  const requestKey = text(fd, 'requestKey', 36)
  if (!isUuid(requestKey)) {
    return { error: 'Форма устарела — закройте её и откройте заново' }
  }
  if (await repeated(requestKey)) {
    refresh()
    return CREATED
  }

  const orderId = text(fd, 'orderId', 36)
  const contractId = text(fd, 'contractId', 36)
  // У заказа период не спрашивают: в отчёте он весь.
  const from = orderId ? '' : text(fd, 'from', 10)
  const to = orderId ? '' : text(fd, 'to', 10)
  const days = Number(text(fd, 'days', 3))

  const errors: Record<string, string> = {}
  if (from && !isIsoDate(from)) errors.from = 'Неверная дата'
  if (to && !isIsoDate(to)) errors.to = 'Неверная дата'
  if (!errors.from && !errors.to && from && to && from > to) {
    errors.to = 'Конец раньше начала'
  }
  if (!REPORT_DAYS.some((d) => d === days)) errors.days = 'Выберите срок'
  if (Object.keys(errors).length) return { errors }

  const db = getDb()
  if (!isUuid(orderId || contractId)) return { error: TARGET_GONE }
  const [target] = orderId
    ? await db
        .select({
          contractId: orders.contractId,
          contract: contracts.number,
          order: orders.number,
          campaign: orders.campaignName,
          advertiser: advertisers.name,
        })
        .from(orders)
        .innerJoin(contracts, eq(contracts.id, orders.contractId))
        .innerJoin(advertisers, eq(advertisers.id, contracts.advertiserId))
        .where(eq(orders.id, orderId))
    : await db
        .select({
          contractId: contracts.id,
          contract: contracts.number,
          order: sql<null>`null`,
          campaign: contracts.campaignName,
          advertiser: advertisers.name,
        })
        .from(contracts)
        .innerJoin(advertisers, eq(advertisers.id, contracts.advertiserId))
        .where(eq(contracts.id, contractId))
  if (!target) return { error: TARGET_GONE }

  const now = new Date()
  const data = buildReport(
    {
      advertiser: target.advertiser,
      contract: target.contract,
      order: target.order,
      campaign: target.campaign,
      from: from || null,
      to: to || null,
      note: text(fd, 'note', 1000),
      withMoney: fd.get('withMoney') === 'on',
    },
    await reportSource(
      orderId ? { orderId } : { contractId: target.contractId },
    ),
    now,
  )
  const rows = data.publications.length + data.services.length
  if (!rows) {
    return {
      error: orderId
        ? 'В заказе нет публикаций и услуг'
        : from || to
          ? 'За этот период публикаций и услуг нет. Заявки в отчёт не входят'
          : 'По договору нет публикаций и услуг. Заявки в отчёт не входят',
    }
  }
  if (rows > MAX_REPORT_ROWS) {
    return {
      error: `В отчёте ${rows} строк, а помещается ${MAX_REPORT_ROWS}. ${orderId ? 'Сделайте отчёт по договору за период' : 'Выберите период короче'}`,
    }
  }

  const scope = `${orderId ? `order:${orderId}` : `contract:${target.contractId}`}:${from}:${to}`
  try {
    // Договор держим, чтобы двое сразу не получили одну версию.
    await db.batch([
      lockContract(target.contractId),
      db.insert(clientReports).values({
        contractId: target.contractId,
        orderId: orderId || null,
        scope,
        version: sql`(select coalesce(max(r.version), 0) + 1 from client_reports r where r.scope = ${scope})`,
        data,
        requestKey,
        expiresAt: new Date(now.getTime() + days * 86_400_000),
        createdBy: user.name,
      }),
    ])
  } catch (err) {
    if (isForeignKeyViolation(err)) return { error: TARGET_GONE }
    if (!isUniqueViolation(err, REPORT_REQUEST_INDEX)) throw err
  }
  refresh()
  return CREATED
}

/** Закрыть ссылку насовсем: вернуть нельзя, можно создать новую версию. */
export async function revokeReport(id: string): Promise<FormState> {
  const user = await requireRole(EDITORS)
  const revoked = isUuid(id)
    ? await getDb()
        .update(clientReports)
        .set({ revokedAt: new Date(), revokedBy: user.name })
        .where(and(eq(clientReports.id, id), isNull(clientReports.revokedAt)))
        .returning({ id: clientReports.id })
    : []
  refresh()
  return revoked.length
    ? { ok: true, message: 'Ссылка больше не открывается' }
    : { error: 'Ссылку уже отозвали' }
}
