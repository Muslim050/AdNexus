import 'server-only'
import { and, desc, eq, isNull, or, sql, type SQL } from 'drizzle-orm'
import { getDb } from '@/db'
import { advertisers, offers, orders } from '@/db/schema'
import { getCurrentUser, requireRight } from '@/lib/auth'
import { offerState } from '@/lib/offers'
import { isUuid } from '@/lib/packages'
import { isOfferKey, offerHref } from '@/lib/reportLink'
import { can, grantOf, type SessionUser } from '@/lib/roles'
import { todayTashkent } from '@/lib/week'
import { ownClient } from './clientScope'

/** Сколько последних КП показываем в списке. */
export const OFFERS_LIMIT = 200

/** Версия последняя у своего номера. */
export const lastOffer = sql<boolean>`not exists (
  select 1 from offers newer
  where newer.number = offers.number and newer.version > offers.version)`

/** Номер снят: аннулирована эта версия или та, что её заменила. */
const withdrawn = sql<boolean>`exists (
  select 1 from offers v where v.number = offers.number
    and v.version >= offers.version and v.voided_at is not null)`

/** КП и заказы из них записываем по одному. */
export const lockOffers = () =>
  getDb().execute(sql`select pg_advisory_xact_lock(hashtext('offers'))`)

/**
 * В одном батче с заказом: пока его проверяли, КП могли заменить или
 * аннулировать. Отменяет батч делением на ноль, как `keepsRules`.
 */
export const keepsOffer = (id: string) =>
  getDb().execute(sql`
    select 1 / (case when exists (
      select 1 from offers where id = ${id}::uuid
        and accepted_at is not null and voided_at is null and ${lastOffer}
    ) then 1 else 0 end) as ok`)

/** КП, которые человек видит: своих клиентов и свои — без карточки клиента. */
export function visibleOffers(user: SessionUser): SQL | undefined {
  if (grantOf(user.role, 'offers.read') === 'all') return undefined
  return or(
    ownClient(offers.advertiserId, user, 'offers.read'),
    and(isNull(offers.advertiserId), eq(offers.ownerId, user.id)),
  )
}

const columns = {
  id: offers.id,
  number: offers.number,
  version: offers.version,
  advertiserId: offers.advertiserId,
  data: offers.data,
  validUntil: offers.validUntil,
  acceptedAt: offers.acceptedAt,
  acceptedBy: offers.acceptedBy,
  acceptedNote: offers.acceptedNote,
  voidedAt: offers.voidedAt,
  voidedBy: offers.voidedBy,
  expiresAt: offers.expiresAt,
  createdBy: offers.createdBy,
  createdAt: offers.createdAt,
  last: lastOffer,
  withdrawn,
}

/** КП, новые сверху. */
export async function listOffers() {
  const user = await requireRight('offers.read')
  const rows = await getDb()
    .select({
      ...columns,
      brand: advertisers.name,
      orderId: orders.id,
      orderNumber: orders.number,
      orderTotal: sql<string | null>`(
        select sum(i.amount) from order_items i where i.order_id = ${orders.id})`,
    })
    .from(offers)
    .leftJoin(orders, eq(orders.offerId, offers.id))
    .leftJoin(advertisers, eq(advertisers.id, offers.advertiserId))
    .where(visibleOffers(user))
    .orderBy(desc(offers.createdAt), desc(offers.id))
    .limit(OFFERS_LIMIT)
  const today = todayTashkent()
  const now = new Date()
  return rows.map(
    ({
      data,
      voidedAt,
      acceptedAt,
      expiresAt,
      createdAt,
      last,
      withdrawn,
      ...o
    }) => ({
      ...o,
      client: data.client,
      campaign: data.campaign,
      start: data.start,
      discount: data.discount,
      note: data.note,
      total: data.total,
      rows: data.rows.map(({ kind, id, units, name, amount, manual }) => ({
        kind,
        id,
        units,
        name,
        amount,
        manual,
      })),
      href: offerHref(o.id),
      last,
      state: offerState(
        { voidedAt, acceptedAt, validUntil: o.validUntil, replaced: !last },
        today,
      ),
      acceptedAt: acceptedAt?.toISOString() ?? null,
      createdAt: createdAt.toISOString(),
      linkLive: !withdrawn && expiresAt > now,
    }),
  )
}
export type OfferListRow = Awaited<ReturnType<typeof listOffers>>[number]

/**
 * КП по ссылке: клиенту — без входа, пока ссылка действует, сотруднику, которому
 * оно видно, — всегда. null — снаружи причину не различить.
 */
export async function openedOffer(id: string, key: string) {
  if (!isUuid(id) || !isOfferKey(id, key)) return null
  const read = async (where?: SQL) => {
    const [row] = await getDb()
      .select(columns)
      .from(offers)
      .where(and(eq(offers.id, id), where))
    return row
  }
  const offer = await read()
  if (!offer) return null
  if (offer.withdrawn || offer.expiresAt <= new Date()) {
    const user = await getCurrentUser()
    if (!user || !can(user, 'offers.read')) return null
    if (!(await read(visibleOffers(user)))) return null
  }
  const { number, version, data, validUntil, last } = offer
  return {
    number,
    version,
    data,
    validUntil,
    state: offerState({ ...offer, replaced: !last }, todayTashkent()),
  }
}
export type OpenedOffer = NonNullable<Awaited<ReturnType<typeof openedOffer>>>

/**
 * Почему из этого КП заказ не оформить; null — можно. `parties` — бренд и договор
 * заказа.
 */
export async function offerRefusal(
  id: string,
  parties: { advertiserId: string; contractId: string },
  user: SessionUser,
): Promise<string | null> {
  const [offer] = isUuid(id)
    ? await getDb()
        .select({
          ...columns,
          ordered,
          sameClient: sql<boolean>`offers.advertiser_id is null
            or offers.advertiser_id = ${parties.advertiserId}::uuid
            or offers.advertiser_id = (select k.advertiser_id from contracts k where k.id = ${parties.contractId}::uuid)`,
        })
        .from(offers)
        .where(and(eq(offers.id, id), visibleOffers(user)))
    : []
  if (!offer) return 'КП не найдено — обновите страницу'
  return (
    notForOrder(offer) ??
    (offer.sameClient ? null : 'КП составлено для другого клиента')
  )
}

const ordered = sql<boolean>`exists (select 1 from orders o where o.offer_id = offers.id)`

/** Заказ — только из принятой и ещё не оформленной версии КП. */
function notForOrder(
  offer: Omit<Parameters<typeof offerState>[0], 'replaced'> & {
    last: boolean
    ordered: boolean
  },
) {
  const state = offerState({ ...offer, replaced: !offer.last }, todayTashkent())
  if (state !== 'accepted') {
    return 'Клиент не принял эту версию КП, или её заменили. Обновите страницу'
  }
  return offer.ordered ? 'По этому КП заказ уже оформлен' : null
}

/** КП, с которого начинают форму заказа, или почему с него начать нельзя. */
export async function offerToOrder(id: string) {
  const user = await requireRight('orders.write')
  const [offer] =
    isUuid(id) && can(user, 'offers.read')
      ? await getDb()
          .select({ ...columns, ordered })
          .from(offers)
          .where(and(eq(offers.id, id), visibleOffers(user)))
      : []
  const refusal = offer ? notForOrder(offer) : 'КП из ссылки не найдено'
  if (refusal) return { refusal }
  const { data, number, advertiserId } = offer
  return {
    offer: {
      id,
      number,
      advertiserId,
      campaign: data.campaign,
      rows: data.rows.map(({ kind, id, units, amount }) => ({
        kind,
        id,
        units,
        amount,
      })),
    },
  }
}
export type OfferToOrder = NonNullable<
  Awaited<ReturnType<typeof offerToOrder>>['offer']
>
