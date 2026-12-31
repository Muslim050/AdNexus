'use server'

import { revalidatePath } from 'next/cache'
import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { getDb } from '@/db'
import {
  REPORT_REQUEST_INDEX,
  advertisers,
  bookingFacts,
  clientReports,
  contracts,
  orders,
} from '@/db/schema'
import { requireRight } from '@/lib/auth'
import {
  MAX_REPORT_ROWS,
  REPORT_DAYS,
  buildReport,
  type ReportData,
} from '@/lib/clientReport'
import { reportSource } from '@/lib/data/clientReports'
import { notYourClient } from '@/lib/data/ownership'
import { lockContract } from '@/lib/data/payments'
import {
  isForeignKeyViolation,
  isUniqueViolation,
  text,
  type FormState,
} from '@/lib/forms'
import { isUuid } from '@/lib/packages'
import { isIsoDate } from '@/lib/week'

const TARGET_GONE = 'Договор или заказ не найден — обновите страницу'

function refresh() {
  revalidatePath('/reports')
  revalidatePath('/facts')
  revalidatePath('/orders/plans/[id]', 'page')
  revalidatePath('/orders/finance/[contractId]', 'page')
}

const DAY = 86_400_000

/** Непроверенные показы создать отчёт не мешают, но сказать о них надо. */
const created = ({ totals }: ReportData): FormState => ({
  ok: true,
  message: totals.unverified
    ? `Отчёт создан, он промежуточный. Публикаций с показами на проверке: ${totals.unverified}`
    : 'Отчёт создан',
})

interface Asked {
  requestKey: string
  scope: string
  note: string
  days: number
  withMoney: boolean
}

/**
 * Отчёт с этим ключом формы уже есть: ответ потерялся, а запись дошла. Если с
 * тех пор поля поменяли, успехом это не назвать: в отчёте прежние.
 */
async function repeated(asked: Asked): Promise<FormState | null> {
  const [found] = await getDb()
    .select({
      scope: clientReports.scope,
      data: clientReports.data,
      expiresAt: clientReports.expiresAt,
    })
    .from(clientReports)
    .where(eq(clientReports.requestKey, asked.requestKey))
  if (!found) return null
  refresh()
  const { data } = found
  const days = Math.round(
    (found.expiresAt.getTime() - Date.parse(data.takenAt)) / DAY,
  )
  const same =
    found.scope === asked.scope &&
    data.note === asked.note &&
    !!data.money === asked.withMoney &&
    days === asked.days
  return same
    ? created(data)
    : {
        error:
          'Отчёт уже создан с прежними полями, он в списке. Чтобы сделать другой, закройте форму и откройте заново',
      }
}

/**
 * Все скриншоты снимка ещё стоят в фактах. Пока отчёт записывали, факт могли
 * поправить: его действие отчёта не увидело и файл удалило.
 */
async function shotsInPlace(data: ReportData) {
  const paths = data.publications.flatMap((p) => p.screenshot?.pathname ?? [])
  if (!paths.length) return true
  const [{ n }] = await getDb()
    .select({
      n: sql<number>`count(distinct ${bookingFacts.screenshot}->>'pathname')::int`,
    })
    .from(bookingFacts)
    .where(inArray(sql`${bookingFacts.screenshot}->>'pathname'`, paths))
  return n >= new Set(paths).size
}

/** Снимок данных для клиента: по заказу или по договору за период. */
export async function createReport(
  _prev: FormState,
  fd: FormData,
): Promise<FormState> {
  const user = await requireRight('reports.write')
  const requestKey = text(fd, 'requestKey', 36)
  if (!isUuid(requestKey)) {
    return { error: 'Форма устарела — закройте её и откройте заново' }
  }
  // Регистр один: по id считаются версии.
  const orderId = text(fd, 'orderId', 36).toLowerCase()
  const contractId = text(fd, 'contractId', 36).toLowerCase()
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

  if (!isUuid(orderId || contractId)) return { error: TARGET_GONE }
  const foreign = await (orderId
    ? notYourClient('reports.write', 'order', orderId, user)
    : notYourClient('reports.write', 'contract', contractId, user))
  if (foreign) return foreign
  const asked: Asked = {
    requestKey,
    scope: `${orderId ? `order:${orderId}` : `contract:${contractId}`}:${from}:${to}`,
    note: text(fd, 'note', 1000),
    days,
    withMoney: fd.get('withMoney') === 'on',
  }
  const before = await repeated(asked)
  if (before) return before

  const db = getDb()
  // Сторона договора: сам бренд или его агентство.
  const client = alias(advertisers, 'client')
  const [target] = orderId
    ? await db
        .select({
          contractId: orders.contractId,
          contract: contracts.number,
          order: orders.number,
          campaign: orders.campaignName,
          advertiser: advertisers.name,
          clientKind: client.kind,
          clientName: client.name,
        })
        .from(orders)
        .innerJoin(contracts, eq(contracts.id, orders.contractId))
        .innerJoin(client, eq(client.id, contracts.advertiserId))
        .innerJoin(advertisers, eq(advertisers.id, orders.advertiserId))
        .where(eq(orders.id, orderId))
    : await db
        .select({
          contractId: contracts.id,
          contract: contracts.number,
          order: sql<null>`null`,
          campaign: contracts.campaignName,
          advertiser: client.name,
          clientKind: client.kind,
          clientName: client.name,
        })
        .from(contracts)
        .innerJoin(client, eq(client.id, contracts.advertiserId))
        .where(eq(contracts.id, contractId))
  if (!target) return { error: TARGET_GONE }

  const now = new Date()
  const viaAgency = target.clientKind === 'agency'
  const data = buildReport(
    {
      advertiser: target.advertiser,
      ...(viaAgency && orderId ? { agency: target.clientName } : {}),
      contract: target.contract,
      order: target.order,
      campaign: target.campaign,
      from: from || null,
      to: to || null,
      note: asked.note,
      withMoney: asked.withMoney,
      withBrands: viaAgency && !orderId,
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

  const id = crypto.randomUUID()
  try {
    // Договор держим, чтобы двое сразу не получили одну версию.
    await db.batch([
      lockContract(target.contractId),
      db.insert(clientReports).values({
        id,
        contractId: target.contractId,
        orderId: orderId || null,
        scope: asked.scope,
        version: sql`(select coalesce(max(r.version), 0) + 1 from client_reports r where r.scope = ${asked.scope})`,
        data,
        requestKey,
        expiresAt: new Date(now.getTime() + days * DAY),
        createdBy: user.name,
      }),
    ])
  } catch (err) {
    if (isForeignKeyViolation(err)) return { error: TARGET_GONE }
    if (!isUniqueViolation(err, REPORT_REQUEST_INDEX)) throw err
    const twin = await repeated(asked)
    if (twin) return twin
    throw err
  }
  if (!(await shotsInPlace(data))) {
    // Ссылку на него ещё никто не видел.
    await db.delete(clientReports).where(eq(clientReports.id, id))
    return { error: 'Пока создавали отчёт, факт изменили. Создайте ещё раз' }
  }
  refresh()
  return created(data)
}

/** Закрыть ссылку насовсем: вернуть нельзя, можно создать новую версию. */
export async function revokeReport(id: string): Promise<FormState> {
  const user = await requireRight('reports.write')
  const foreign = await notYourClient('reports.write', 'report', id, user)
  if (foreign) return foreign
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
