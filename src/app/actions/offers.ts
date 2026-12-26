'use server'

import { revalidatePath } from 'next/cache'
import { and, eq, isNull, notExists, sql } from 'drizzle-orm'
import { getDb } from '@/db'
import { OFFER_REQUEST_INDEX, advertisers, offers, orders } from '@/db/schema'
import { requireRight } from '@/lib/auth'
import { sellerDetails } from '@/lib/data/documents'
import { lastOffer, lockOffers } from '@/lib/data/offers'
import { orderCatalog } from '@/lib/data/orderCatalog'
import { notYourClient } from '@/lib/data/ownership'
import { DOC_LINK_DAYS, rowsTotal } from '@/lib/documents'
import {
  isUniqueViolation,
  percentField,
  text,
  type FormState,
} from '@/lib/forms'
import { NEW_CLIENT, offerRows, type OfferData } from '@/lib/offers'
import { readPositions } from '@/lib/orders'
import { isUuid } from '@/lib/packages'
import { isIsoDate, todayTashkent } from '@/lib/week'

const OFFER_GONE = 'КП не найдено — обновите страницу'
const DAY = 86_400_000

const refresh = () => revalidatePath('/orders/offers')

async function repeated(requestKey: string): Promise<FormState | null> {
  const [found] = await getDb()
    .select({ number: offers.number })
    .from(offers)
    .where(eq(offers.requestKey, requestKey))
  if (!found) return null
  refresh()
  return {
    ok: true,
    message: `КП № ${found.number} уже создано прошлой отправкой. Правки, внесённые после неё, не вошли`,
  }
}

/** Новое КП или, с `replaces`, новая версия. Цены считает сервер по прайсу. */
export async function createOffer(
  _prev: FormState,
  fd: FormData,
): Promise<FormState> {
  const user = await requireRight('offers.write')
  const requestKey = text(fd, 'requestKey', 36)
  if (!isUuid(requestKey)) {
    return { error: 'Форма устарела — закройте её и откройте заново' }
  }
  const before = await repeated(requestKey)
  if (before) return before

  const picked = text(fd, 'advertiserId', 36)
  const typedName = text(fd, 'clientName', 200)
  const start = text(fd, 'start', 10)
  const validUntil = text(fd, 'validUntil', 10)
  const discount = percentField(fd, 'discount')
  const errors: Record<string, string> = {}
  if (picked !== NEW_CLIENT && !isUuid(picked)) {
    errors.advertiserId = 'Выберите клиента'
  }
  if (picked === NEW_CLIENT && !typedName) {
    errors.clientName = 'Укажите название клиента'
  }
  if (!isIsoDate(start)) errors.start = 'Укажите дату'
  if (!isIsoDate(validUntil)) errors.validUntil = 'Укажите дату'
  else if (validUntil < todayTashkent()) {
    errors.validUntil = 'Этот день уже прошёл'
  }
  if (discount === false) errors.discount = 'Процент от 0 до 100'
  const read = readPositions(String(fd.get('positions') ?? ''))
  if (!read.ok) Object.assign(errors, read.errors)
  if (Object.keys(errors).length || !read.ok || discount === false) {
    return { errors }
  }

  if (picked !== NEW_CLIENT) {
    const foreign = await notYourClient('offers.write', 'client', picked, user)
    if (foreign) return foreign
  }
  const db = getDb()
  const replaces = text(fd, 'replaces', 36)
  const [base] = isUuid(replaces)
    ? await db
        .select({
          number: offers.number,
          version: offers.version,
          // Клиента в новой версии могли сменить на «нового» — КП остаётся у
          // его прежнего ответственного.
          ownerId: sql<string>`coalesce(${advertisers.managerId}, ${offers.ownerId})`,
        })
        .from(offers)
        .leftJoin(advertisers, eq(advertisers.id, offers.advertiserId))
        .where(eq(offers.id, replaces))
    : []
  if (replaces && !base) return { error: OFFER_GONE }
  if (base) {
    const foreign = await notYourClient('offers.write', 'offer', replaces, user)
    if (foreign) return foreign
  }

  const [catalog, from, [client]] = await Promise.all([
    orderCatalog(),
    sellerDetails(),
    picked === NEW_CLIENT
      ? [{ id: null, name: typedName }]
      : db
          .select({
            id: advertisers.id,
            name: sql<string>`coalesce(nullif(${advertisers.legalName}, ''), ${advertisers.name})`,
          })
          .from(advertisers)
          .where(eq(advertisers.id, picked)),
  ])
  if (!client) return { errors: { advertiserId: 'Клиент не найден' } }
  if (!from) {
    return {
      error:
        'Сначала заполните реквизиты продавца: «Справочник» → «Реквизиты». Без них КП не собрать',
    }
  }
  const priced = offerRows(read.positions, catalog, start, discount)
  if (!priced.ok) return { errors: priced.errors }
  const total = rowsTotal(priced.rows)
  // Итог из формы — сверка: сотрудник назвал клиенту то, что видел.
  if (text(fd, 'total', 32) !== total.toFixed(2)) {
    refresh()
    return {
      error:
        'Прайс изменился, пока форма была открыта. Проверьте суммы и отправьте ещё раз',
    }
  }

  const now = new Date()
  const data: OfferData = {
    template: 1,
    takenAt: now.toISOString(),
    seller: {
      name: from.legalName,
      requisites: from.requisites,
      signer: from.signer,
      vatNote: from.vatNote,
    },
    client: client.name,
    campaign: text(fd, 'campaignName', 300),
    start,
    discount,
    rows: priced.rows,
    total,
    note: text(fd, 'note', 2000),
  }
  // Ссылка живёт не меньше самого предложения.
  const expiresAt = new Date(
    Math.max(now.getTime(), Date.parse(validUntil)) + DOC_LINK_DAYS * DAY,
  )
  // КП без карточки клиента остаётся за автором, кто бы его ни правил.
  const ownerId = base?.ownerId ?? user.id
  const number = base
    ? sql`${base.number}::int`
    : sql`(select coalesce(max(n.number), 0) + 1 from offers n)`
  let saved: { number: number }[] = []
  try {
    const [, result] = await db.batch([
      // По одному: двое сразу не получат один номер.
      lockOffers(),
      db.execute<{ number: number }>(sql`
        insert into offers (number, version, advertiser_id, owner_id, data, valid_until, expires_at, request_key, created_by)
        select ${number}, ${(base?.version ?? 0) + 1}::int, ${client.id}::uuid, ${ownerId}::uuid,
          ${JSON.stringify(data)}::jsonb, ${validUntil}::date, ${expiresAt.toISOString()}::timestamptz,
          ${requestKey}::uuid, ${user.name}
        where ${
          base
            ? // Пока форма была открыта, КП могли переписать, снять или
              // оформить по нему заказ.
              sql`(select max(v.version) from offers v where v.number = ${base.number}) = ${base.version}
                and exists (select 1 from offers v where v.id = ${replaces}::uuid and v.voided_at is null)
                and not exists (select 1 from orders o where o.offer_id = ${replaces}::uuid)`
            : sql`true`
        }
        returning number`),
    ])
    saved = result.rows
  } catch (err) {
    if (!isUniqueViolation(err, OFFER_REQUEST_INDEX)) throw err
  }
  const again = saved.length ? null : await repeated(requestKey)
  refresh()
  if (again) return again
  return saved.length
    ? {
        ok: true,
        message: `КП № ${saved[0].number}${base ? `, версия ${base.version + 1},` : ''} создано`,
      }
    : {
        error:
          'Пока форма была открыта, КП изменили или оформили по нему заказ. Обновите страницу',
      }
}

/** Клиент согласился с этой версией: записываем кто, когда и чем подтвердил. */
export async function acceptOffer(
  _prev: FormState,
  fd: FormData,
): Promise<FormState> {
  const user = await requireRight('offers.write')
  const id = text(fd, 'id', 36)
  if (!isUuid(id)) return { error: OFFER_GONE }
  const foreign = await notYourClient('offers.write', 'offer', id, user)
  if (foreign) return foreign
  const note = text(fd, 'acceptedNote', 500)
  if (!note) {
    return {
      errors: { acceptedNote: 'Укажите, чем клиент подтвердил согласие' },
    }
  }
  const done = await getDb()
    .update(offers)
    .set({ acceptedAt: new Date(), acceptedBy: user.name, acceptedNote: note })
    .where(
      and(
        eq(offers.id, id),
        isNull(offers.acceptedAt),
        isNull(offers.voidedAt),
        sql`${offers.validUntil} >= ${todayTashkent()}::date`,
        lastOffer,
      ),
    )
    .returning({ number: offers.number })
  refresh()
  return done.length
    ? { ok: true, message: `КП № ${done[0].number} принято` }
    : {
        error:
          'Принять нельзя: срок вышел, КП заменили, аннулировали или уже приняли. Обновите страницу',
      }
}

/** Аннулировать КП. Если по нему есть заказ — сначала отменяют заказ. */
export async function voidOffer(id: string): Promise<FormState> {
  const user = await requireRight('offers.write')
  if (!isUuid(id)) return { error: OFFER_GONE }
  const foreign = await notYourClient('offers.write', 'offer', id, user)
  if (foreign) return foreign
  const db = getDb()
  const [, done] = await db.batch([
    // Заказ из этого КП могли записывать прямо сейчас.
    lockOffers(),
    db
      .update(offers)
      .set({ voidedAt: new Date(), voidedBy: user.name })
      .where(
        and(
          eq(offers.id, id),
          isNull(offers.voidedAt),
          notExists(
            db
              .select({ id: orders.id })
              .from(orders)
              .where(sql`orders.offer_id = offers.id`),
          ),
        ),
      )
      .returning({ number: offers.number }),
  ])
  refresh()
  return done.length
    ? { ok: true, message: `КП № ${done[0].number} аннулировано` }
    : { error: 'КП уже аннулировано, или по нему оформлен заказ' }
}
