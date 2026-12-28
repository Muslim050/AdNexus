import 'server-only'
import { and, asc, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm'
import { getDb } from '@/db'
import {
  advertisers,
  contracts,
  payments,
  statementImports,
  statementRows,
} from '@/db/schema'
import { requireRight } from '@/lib/auth'
import { hasPgCode } from '@/lib/forms'
import {
  operationKey,
  printKey,
  sumKey,
  type KnownPayments,
  type StatementContract,
} from '@/lib/statement'

const paidDay = sql<string>`(${payments.paidAt} at time zone 'Asia/Tashkent')::date::text`

/** Договоры всех клиентов: выписка одна на всех. */
export async function statementContracts(): Promise<StatementContract[]> {
  await requireRight('statements.import')
  return getDb()
    .select({
      id: contracts.id,
      number: contracts.number,
      client: advertisers.name,
    })
    .from(contracts)
    .innerJoin(advertisers, eq(advertisers.id, contracts.advertiserId))
    .orderBy(asc(contracts.number))
}

/** Что на эти дни уже внесено: из выписок этого счёта и вообще. */
export async function knownPayments(
  account: string,
  days: string[],
): Promise<KnownPayments> {
  await requireRight('statements.import')
  if (!days.length) return { operations: [], prints: [], payments: [] }
  const db = getDb()
  const [rows, paid] = await Promise.all([
    db
      .select({
        ref: statementRows.ref,
        day: statementRows.day,
        amount: statementRows.amount,
        payer: statementRows.payer,
      })
      .from(statementRows)
      .where(
        and(
          eq(statementRows.account, account),
          inArray(statementRows.day, days),
          // Удалённое поступление строку не держит.
          isNotNull(statementRows.paymentId),
        ),
      ),
    db
      .select({
        contractId: payments.contractId,
        day: paidDay,
        amount: payments.amount,
      })
      .from(payments)
      .where(inArray(paidDay, days)),
  ])
  const known: KnownPayments = { operations: [], prints: [], payments: [] }
  for (const { ref, day, amount, payer } of rows) {
    if (!day || !amount) continue
    if (ref)
      known.operations.push({ key: operationKey(ref, day, amount), payer })
    known.prints.push(printKey(payer, day, amount))
  }
  for (const p of paid) {
    known.payments.push({
      contractId: p.contractId,
      key: sumKey(p.day, p.amount),
    })
  }
  return known
}

/** Загрузки одного счёта идут по очереди: первый запрос батча. */
export const lockAccount = (account: string) =>
  getDb().execute(
    sql`select pg_advisory_xact_lock(hashtext(${`statement:${account}`}))`,
  )

/** Договоры — всегда по id: две загрузки не встанут друг против друга. */
export const lockContracts = (ids: string[]) =>
  getDb()
    .select({ id: contracts.id })
    .from(contracts)
    .where(inArray(contracts.id, ids))
    .orderBy(asc(contracts.id))
    .for('no key update')

export interface CheckedRow {
  ref: string
  payer: string
  day: string
  amount: string
  contractId: string
  /** Человек видел, что похоже на дубль, и всё равно вносит. */
  force: boolean
}

/**
 * Роняет транзакцию, если, пока сотрудник смотрел на строки, что-то из них уже
 * внесли. Только после `lockAccount` и `lockContracts`.
 */
export const nothingRepeated = (account: string, rows: CheckedRow[]) =>
  getDb().execute(sql`
    select 1 / (case when exists (
      select 1 from jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
        as r(ref text, payer text, day date, amount numeric, "contractId" uuid, force boolean)
      where exists (
        select 1 from statement_rows s
        where s.account = ${account} and s.payment_id is not null
          and s.day = r.day and s.amount = r.amount
          and case when r.ref <> ''
            then s.ref = r.ref and (not r.force or lower(s.payer) = lower(r.payer))
            else not r.force and lower(s.payer) = lower(r.payer) end
      ) or not r.force and exists (
        select 1 from payments p
        where p.contract_id = r."contractId" and p.amount = r.amount
          and (p.paid_at at time zone 'Asia/Tashkent')::date = r.day
      )
    ) then 0 else 1 end) as ok`)

export const isRepeated = (err: unknown) => hasPgCode(err, '22012')

export const STATEMENTS_LIMIT = 20

/** Последние загрузки: сколько строк и денег внесли, что осталось. */
export async function listStatements() {
  await requireRight('statements.import')
  const n = (where: ReturnType<typeof sql>) =>
    sql<number>`(count(*) filter (where ${where}))::int`
  const rows = await getDb()
    .select({
      id: statementImports.id,
      fileName: statementImports.fileName,
      account: statementImports.account,
      createdBy: statementImports.createdBy,
      createdAt: statementImports.createdAt,
      total: sql<number>`count(*)::int`,
      imported: n(sql`${statementRows.result} = 'imported'`),
      /** Без удалённых потом: столько денег от загрузки и осталось. */
      amount: sql<string>`coalesce(sum(${statementRows.amount}) filter (where ${statementRows.result} = 'imported' and ${statementRows.paymentId} is not null), 0)`,
      /** Внесли, а потом поступление удалили. */
      removed: n(
        sql`${statementRows.result} = 'imported' and ${statementRows.paymentId} is null`,
      ),
      /** Приходы, которые не внесли: их ещё можно разобрать. */
      left: n(sql`${statementRows.result} in ('ready', 'review', 'similar')`),
      done: n(sql`${statementRows.result} = 'done'`),
      expense: n(sql`${statementRows.result} = 'expense'`),
      failed: n(sql`${statementRows.result} = 'error'`),
    })
    .from(statementImports)
    .innerJoin(statementRows, eq(statementRows.importId, statementImports.id))
    .groupBy(statementImports.id)
    .orderBy(desc(statementImports.createdAt))
    .limit(STATEMENTS_LIMIT)
  return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }))
}

export type StatementImport = Awaited<ReturnType<typeof listStatements>>[number]

/** Счета прошлых загрузок — подсказать в форме, последний первым. */
export async function statementAccounts(): Promise<string[]> {
  await requireRight('statements.import')
  const rows = await getDb()
    .select({ account: statementImports.account })
    .from(statementImports)
    .groupBy(statementImports.account)
    .orderBy(desc(sql`max(${statementImports.createdAt})`))
    .limit(10)
  return rows.map((r) => r.account)
}

/** Прошлая загрузка по счёту: выбор столбцов. */
export async function lastColumns(account: string) {
  const [row] = await getDb()
    .select({ columns: statementImports.columns })
    .from(statementImports)
    .where(eq(statementImports.account, account))
    .orderBy(desc(statementImports.createdAt))
    .limit(1)
  return row?.columns ?? null
}
