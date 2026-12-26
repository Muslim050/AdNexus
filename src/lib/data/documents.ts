import 'server-only'
import { and, desc, eq, sql, type SQL } from 'drizzle-orm'
import { getDb } from '@/db'
import { advertisers, contracts, documents, seller } from '@/db/schema'
import { getCurrentUser, requireRight } from '@/lib/auth'
import { docState, docTitle } from '@/lib/documents'
import { isUuid } from '@/lib/packages'
import { docHref, isDocKey } from '@/lib/reportLink'
import { can } from '@/lib/roles'
import { ownContract } from './clientScope'

/** Реквизиты продавца; null — их ещё не заполнили. */
export async function sellerDetails() {
  const [row] = await getDb()
    .select({
      legalName: seller.legalName,
      requisites: seller.requisites,
      signer: seller.signer,
      vatNote: seller.vatNote,
      updatedBy: seller.updatedBy,
      updatedAt: seller.updatedAt,
    })
    .from(seller)
  return row ?? null
}
export type SellerDetails = NonNullable<
  Awaited<ReturnType<typeof sellerDetails>>
>

/** Покупатель — сторона договора: сам бренд или его агентство. */
export async function buyerOf(contractId: string) {
  const [row] = await getDb()
    .select({
      name: sql<string>`coalesce(nullif(${contracts.legalName}, ''), nullif(${advertisers.legalName}, ''), ${advertisers.name})`,
      requisites: advertisers.requisites,
      number: contracts.number,
      date: contracts.startDate,
    })
    .from(contracts)
    .innerJoin(advertisers, eq(advertisers.id, contracts.advertiserId))
    .where(eq(contracts.id, contractId))
  return row
}

/** Версия `d` — последняя у своего номера. */
const isLast = (d: SQL) => sql`not exists (
  select 1 from documents newer where newer.kind = ${d}.kind
    and newer.number = ${d}.number and newer.version > ${d}.version)`

/** Последняя версия своего номера. */
export const lastDocument = sql<boolean>`${isLast(sql.raw('documents'))}`
/** Номер снят: аннулирована эта версия или та, что её заменила. */
const withdrawn = sql<boolean>`exists (
  select 1 from documents v where v.kind = documents.kind
    and v.number = documents.number and v.version >= documents.version
    and v.voided_at is not null)`

/**
 * Строки, уже вошедшие в действующие акты заказа, кроме акта `exceptNumber`:
 * его как раз переписывают.
 */
export const actedKeys = (orderId: string, exceptNumber: number | null) => sql`
  select r->>'key' as key
  from documents d cross join jsonb_array_elements(d.data->'rows') r
  where d.kind = 'act' and d.order_id = ${orderId}::uuid
    and d.voided_at is null and ${isLast(sql.raw('d'))}
    and d.number is distinct from ${exceptNumber}::int`

/** Документы заказа или всех заказов договора, новые сверху. */
export async function documentsOf(
  target: { orderId: string } | { contractId: string },
) {
  const user = await requireRight('documents.read')
  const where =
    'orderId' in target
      ? eq(documents.orderId, target.orderId)
      : eq(documents.contractId, target.contractId)
  const rows = await getDb()
    .select({
      id: documents.id,
      kind: documents.kind,
      number: documents.number,
      version: documents.version,
      orderId: documents.orderId,
      // Весь снимок в список не тянем.
      order: sql<number>`(${documents.data}->>'order')::int`,
      total: sql<string>`${documents.data}->>'total'`,
      toPay: sql<string | null>`${documents.data}->>'toPay'`,
      until: sql<string | null>`${documents.data}->>'until'`,
      note: sql<string>`${documents.data}->>'note'`,
      file: documents.file,
      signedBy: documents.signedBy,
      voidedAt: documents.voidedAt,
      voidedBy: documents.voidedBy,
      expiresAt: documents.expiresAt,
      createdBy: documents.createdBy,
      createdAt: documents.createdAt,
      last: lastDocument,
      withdrawn,
    })
    .from(documents)
    // По ссылке видны суммы и реквизиты: чужому не показываем и её.
    .where(
      and(where, ownContract(documents.contractId, user, 'documents.read')),
    )
    .orderBy(desc(documents.createdAt), desc(documents.id))
  return rows.map(
    ({ voidedAt, expiresAt, createdAt, last, withdrawn, ...d }) => ({
      ...d,
      title: docTitle(d),
      href: docHref(d.id),
      last,
      state: docState({ voidedAt, signed: !!d.file, replaced: !last }),
      createdAt: createdAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
      linkLive: !withdrawn && expiresAt > new Date(),
    }),
  )
}
export type DocumentRow = Awaited<ReturnType<typeof documentsOf>>[number]

/**
 * Документ по ссылке. Клиенту — без входа, пока ссылка действует; сотруднику,
 * которому он виден, — всегда. null — снаружи причину не различить.
 */
export async function openedDocument(id: string, key: string) {
  if (!isUuid(id) || !isDocKey(id, key)) return null
  const read = async (where?: SQL) => {
    const [row] = await getDb()
      .select({
        kind: documents.kind,
        number: documents.number,
        version: documents.version,
        data: documents.data,
        signed: sql<boolean>`${documents.file} is not null`,
        voidedAt: documents.voidedAt,
        expiresAt: documents.expiresAt,
        last: lastDocument,
        withdrawn,
      })
      .from(documents)
      .where(and(eq(documents.id, id), where))
    return row
  }
  const doc = await read()
  if (!doc) return null
  if (doc.withdrawn || doc.expiresAt <= new Date()) {
    const user = await getCurrentUser()
    if (!user || !can(user, 'documents.read')) return null
    const own = ownContract(documents.contractId, user, 'documents.read')
    if (own && !(await read(own))) return null
  }
  const { kind, version, voidedAt, signed, last, data } = doc
  return {
    kind,
    version,
    data,
    title: docTitle(doc),
    state: docState({ voidedAt, signed, replaced: !last }),
  }
}
export type OpenedDocument = NonNullable<
  Awaited<ReturnType<typeof openedDocument>>
>
