'use server'

import { revalidatePath } from 'next/cache'
import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm'
import { getDb } from '@/db'
import {
  DOC_FILE_INDEX,
  DOC_REQUEST_INDEX,
  documents,
  seller,
} from '@/db/schema'
import { requireRight } from '@/lib/auth'
import { dropFile } from '@/lib/blob'
import {
  actedKeys,
  buyerOf,
  lastDocument,
  sellerDetails,
} from '@/lib/data/documents'
import { notYourClient } from '@/lib/data/ownership'
import { orderPlan } from '@/lib/data/plans'
import {
  DOC_LINK_DAYS,
  actRows,
  buildDocument,
  docTitle,
  isDocKind,
  rowsTotal,
  orderRows,
} from '@/lib/documents'
import { parseAttachedFile } from '@/lib/files'
import {
  formatSum,
  isForeignKeyViolation,
  isUniqueViolation,
  numberField,
  text,
  type FormState,
} from '@/lib/forms'
import { isUuid } from '@/lib/packages'
import { isIsoDate } from '@/lib/week'

const DOC_GONE = 'Документ не найден — обновите страницу'
const ORDER_GONE = 'Заказ не найден — обновите страницу'
const DAY = 86_400_000

function refresh() {
  revalidatePath('/orders/plans/[id]', 'page')
  revalidatePath('/orders/finance/[contractId]', 'page')
}

/** Документ, уже записанный этой формой: ответ потерялся или был двойной клик. */
async function repeated(requestKey: string): Promise<FormState | null> {
  const [found] = await getDb()
    .select({ kind: documents.kind, number: documents.number })
    .from(documents)
    .where(eq(documents.requestKey, requestKey))
  if (!found) return null
  refresh()
  return {
    ok: true,
    message: `${docTitle(found)} уже создан прошлой отправкой. Правки, внесённые после неё, не вошли`,
  }
}

/**
 * Счёт, акт или спецификация заказа: снимок на сейчас. С `replaces` — новая
 * версия того же номера, без него — новый номер.
 */
export async function issueDocument(
  _prev: FormState,
  fd: FormData,
): Promise<FormState> {
  const user = await requireRight('documents.write')
  const requestKey = text(fd, 'requestKey', 36)
  if (!isUuid(requestKey)) {
    return { error: 'Форма устарела — закройте её и откройте заново' }
  }
  const orderId = text(fd, 'orderId', 36)
  if (!isUuid(orderId)) return { error: ORDER_GONE }
  const foreign = await notYourClient('documents.write', 'order', orderId, user)
  if (foreign) return foreign
  const before = await repeated(requestKey)
  if (before) return before

  const kind = text(fd, 'kind', 10)
  if (!isDocKind(kind)) return { errors: { kind: 'Выберите документ' } }
  const note = text(fd, 'note', 1000)
  const until = kind === 'act' ? text(fd, 'until', 10) : ''
  if (until && !isIsoDate(until)) return { errors: { until: 'Неверная дата' } }

  const db = getDb()
  const replaces = text(fd, 'replaces', 36)
  const [base] = isUuid(replaces)
    ? await db
        .select({
          number: documents.number,
          version: documents.version,
          signed: isNotNull(documents.file),
        })
        .from(documents)
        .where(
          and(
            eq(documents.id, replaces),
            eq(documents.kind, kind),
            eq(documents.orderId, orderId),
          ),
        )
    : []
  if (replaces && !base) return { error: DOC_GONE }
  if (base?.signed) {
    return {
      error:
        'Документ подписан, заменить его нельзя. Если скан приложен по ошибке, сначала уберите его',
    }
  }

  const [plan, from, taken] = await Promise.all([
    orderPlan(orderId),
    sellerDetails(),
    db.execute<{ key: string }>(actedKeys(orderId, base?.number ?? null)),
  ])
  if (!plan) return { error: ORDER_GONE }
  if (!from) {
    return {
      error:
        'Сначала заполните реквизиты продавца: «Справочник» → «Реквизиты». Без них документ не собрать',
    }
  }
  const buyer = await buyerOf(plan.contractId)
  if (!buyer) return { error: ORDER_GONE }

  const rows =
    kind === 'act'
      ? actRows(plan, new Set(taken.rows.map((r) => r.key)), until)
      : orderRows(plan, kind === 'spec')
  if (!rows.length) {
    return {
      error:
        kind === 'act'
          ? `Закрывать актом нечего${until ? ' на эту дату' : ''}: в него входят вышедшие публикации и выполненные услуги, которых нет в других актах`
          : 'В заказе нет позиций',
    }
  }
  // Услуга из пакета без цены: в акт она войдёт вместе с публикациями.
  if (kind === 'act' && !rowsTotal(rows)) {
    return {
      error:
        'Сумма акта — 0: готовы только услуги, цена которых в публикациях пакета. Создайте акт, когда публикации выйдут',
    }
  }
  const data = buildDocument(
    {
      seller: {
        name: from.legalName,
        requisites: from.requisites,
        signer: from.signer,
        vatNote: from.vatNote,
      },
      buyer: { name: buyer.name, requisites: buyer.requisites },
      contract: { number: buyer.number, date: buyer.date },
      order: plan.number,
      brand: plan.advertiserName,
      campaign: plan.campaignName,
      rows,
      ...(kind === 'act' ? { until } : {}),
      ...(kind === 'act' ? {} : { payBy: plan.paymentDue }),
      note,
    },
    new Date(),
  )
  if (kind === 'invoice') {
    const toPay = numberField(fd, 'toPay')
    if (toPay === false) return { errors: { toPay: 'Неверная сумма' } }
    if (!toPay) return { errors: { toPay: 'Сумма больше нуля' } }
    if (toPay > data.total) {
      return {
        errors: {
          toPay: `Больше стоимости заказа: она ${formatSum(data.total)}`,
        },
      }
    }
    data.toPay = toPay
  }

  const number = base
    ? sql`${base.number}::int`
    : sql`(select coalesce(max(n.number), 0) + 1 from documents n where n.kind = ${kind})`
  const id = crypto.randomUUID()
  const [, { rows: saved }] = await db
    .batch([
      // Документы выдаём по одному: двое сразу не получат один номер и не
      // закроют двумя актами одну публикацию.
      db.execute(sql`select pg_advisory_xact_lock(hashtext('documents'))`),
      db.execute<{ number: number }>(sql`
        insert into documents (id, kind, number, version, contract_id, order_id, data, expires_at, request_key, created_by)
        select ${id}::uuid, ${kind}, ${number}, ${(base?.version ?? 0) + 1}::int,
          ${plan.contractId}::uuid, ${orderId}::uuid, ${JSON.stringify(data)}::jsonb,
          ${new Date(Date.now() + DOC_LINK_DAYS * DAY).toISOString()}::timestamptz,
          ${requestKey}::uuid, ${user.name}
        where ${
          base
            ? // Пока форма была открыта, документ могли переписать или снять.
              sql`(select max(v.version) from documents v where v.kind = ${kind} and v.number = ${base.number}) = ${base.version}
                and exists (select 1 from documents v where v.id = ${replaces}::uuid and v.voided_at is null and v.file is null)`
            : sql`true`
        }
          and ${
            kind === 'act'
              ? sql`not exists (select 1 from (${actedKeys(orderId, base?.number ?? null)}) a
                  where a.key in (select jsonb_array_elements_text(${JSON.stringify(rows.map((r) => r.key))}::jsonb)))`
              : sql`true`
          }
        returning number`),
    ])
    .catch((err: unknown) => {
      if (isForeignKeyViolation(err)) return [null, { rows: [] }] as const
      if (isUniqueViolation(err, DOC_REQUEST_INDEX)) {
        return [null, { rows: [] }] as const
      }
      throw err
    })
  const again = saved.length ? null : await repeated(requestKey)
  refresh()
  if (again) return again
  if (!saved.length) {
    return {
      error:
        'Пока форма была открыта, документы заказа изменились. Обновите страницу и проверьте список',
    }
  }
  return {
    ok: true,
    message: `${docTitle({ kind, number: saved[0].number })}${base ? `, версия ${base.version + 1},` : ''} создан${kind === 'spec' ? 'а' : ''}`,
  }
}

/** Аннулировать документ. Подписанный нельзя: сначала убирают скан. */
export async function voidDocument(id: string): Promise<FormState> {
  const user = await requireRight('documents.write')
  if (!isUuid(id)) return { error: DOC_GONE }
  const foreign = await notYourClient('documents.write', 'document', id, user)
  if (foreign) return foreign
  const done = await getDb()
    .update(documents)
    .set({ voidedAt: new Date(), voidedBy: user.name })
    .where(
      and(
        eq(documents.id, id),
        isNull(documents.voidedAt),
        isNull(documents.file),
      ),
    )
    .returning({ kind: documents.kind, number: documents.number })
  refresh()
  return done.length
    ? { ok: true, message: `${docTitle(done[0])}: аннулировано` }
    : { error: 'Документ уже аннулирован или подписан. Обновите страницу' }
}

/** Приложить подписанный скан: с ним проект становится подписанным. */
export async function signDocument(
  _prev: FormState,
  fd: FormData,
): Promise<FormState> {
  const user = await requireRight('documents.write')
  const id = text(fd, 'id', 36)
  if (!isUuid(id)) return { error: DOC_GONE }
  const foreign = await notYourClient('documents.write', 'document', id, user)
  if (foreign) return foreign
  const file = parseAttachedFile(fd.get('file'), 'documents')
  if (!file) return { errors: { file: 'Приложите подписанный скан' } }
  try {
    const db = getDb()
    const [, done] = await db.batch([
      // Вместе с выдачей: подписать и заменить один документ сразу нельзя.
      db.execute(sql`select pg_advisory_xact_lock(hashtext('documents'))`),
      db
        .update(documents)
        .set({ file, signedBy: user.name })
        .where(
          and(
            eq(documents.id, id),
            isNull(documents.file),
            isNull(documents.voidedAt),
            lastDocument,
          ),
        )
        .returning({ id: documents.id }),
    ])
    refresh()
    if (done.length) return { ok: true, message: 'Скан приложен' }
  } catch (err) {
    if (!isUniqueViolation(err, DOC_FILE_INDEX)) throw err
    return {
      error:
        'Этот скан уже приложен к другому документу. Загрузите файл заново',
    }
  }
  const [now] = await getDb()
    .select({ file: documents.file })
    .from(documents)
    .where(eq(documents.id, id))
  // Ответ на первую отправку потерялся: скан уже на месте.
  if (now?.file?.pathname === file.pathname) {
    return { ok: true, message: 'Скан приложен' }
  }
  return {
    error:
      'Скан не приложить: он уже есть, либо документ заменили или аннулировали. Обновите страницу',
  }
}

/** Убрать ошибочный скан: документ снова проект. */
export async function unsignDocument(id: string): Promise<FormState> {
  const user = await requireRight('documents.write')
  if (!isUuid(id)) return { error: DOC_GONE }
  const foreign = await notYourClient('documents.write', 'document', id, user)
  if (foreign) return foreign
  const db = getDb()
  const [was] = await db
    .select({ file: documents.file })
    .from(documents)
    .where(eq(documents.id, id))
  // Убираем именно этот файл: за это время могли приложить другой.
  const done = was?.file
    ? await db
        .update(documents)
        .set({ file: null, signedBy: '' })
        .where(
          and(
            eq(documents.id, id),
            isNotNull(documents.file),
            sql`${documents.file}->>'pathname' = ${was.file.pathname}`,
          ),
        )
        .returning({ id: documents.id })
    : []
  if (done.length) await dropFile(was.file)
  refresh()
  return done.length
    ? { ok: true, message: 'Скан убран, документ снова проект' }
    : { error: 'Скан уже убрали. Обновите страницу' }
}

/** Реквизиты продавца. Выданные документы не меняет: в них снимок. */
export async function saveSeller(
  _prev: FormState,
  fd: FormData,
): Promise<FormState> {
  const user = await requireRight('seller.write')
  const values = {
    legalName: text(fd, 'legalName', 300),
    requisites: text(fd, 'requisites', 2000),
    signer: text(fd, 'signer', 200),
    vatNote: text(fd, 'vatNote', 200),
  }
  const errors: Record<string, string> = {}
  if (!values.legalName) errors.legalName = 'Укажите юр. лицо'
  if (!values.requisites) errors.requisites = 'Укажите реквизиты'
  if (Object.keys(errors).length) return { errors }
  const set = { ...values, updatedBy: user.name, updatedAt: new Date() }
  await getDb()
    .insert(seller)
    .values(set)
    .onConflictDoUpdate({ target: seller.id, set })
  revalidatePath('/directory/seller')
  refresh()
  return { ok: true, message: 'Реквизиты сохранены' }
}
