import 'server-only'
import { and, asc, eq, isNull, sql } from 'drizzle-orm'
import { getDb } from '@/db'
import { advertisers, bookings, contracts, payments } from '@/db/schema'
import { requireRole } from '@/lib/auth'
import { addTotals, type ContractRow } from '@/lib/finance'
import { isUuid } from '@/lib/packages'
import { ROLES } from '@/lib/roles'
import { todayTashkent } from '@/lib/week'
import { bookingsQuery, withDetails } from './bookings'
import { advancesOf, charges, listPayments } from './payments'

/** Чей бренд видно: сотруднику — все (null), рекламодателю — только его. */
async function visibleBrand() {
  const user = await requireRole(ROLES)
  if (user.role !== 'advertiser') return null
  // Бренд не назначен — условие, под которое не подходит никто.
  return user.advertiserId ?? '00000000-0000-0000-0000-000000000000'
}

const money = (today: string) => sql`
  coalesce(sum(c.amount), 0) as total,
  coalesce(sum(c.amount) filter (where c.status = 'sent'), 0) as requests,
  coalesce(sum(c.paid), 0) as paid,
  coalesce(sum(c.due), 0) as left,
  coalesce(sum(c.due) filter (where c.owed and c.pay_by < ${today}::date), 0) as late,
  coalesce(${today}::date - min(c.pay_by) filter (where c.owed and c.due > 0 and c.pay_by < ${today}::date), 0) as late_days,
  coalesce(sum(c.due) filter (where c.owed and c.pay_by is null), 0) as undated`

/** Чьи деньги: бренд договора, а без договора — бренд брони. */
const owner = sql`coalesce(k.advertiser_id, c.advertiser_id)`

type MoneyRow = Record<
  'total' | 'requests' | 'paid' | 'left' | 'late' | 'late_days' | 'undated',
  string
>
const totalsOf = (row: MoneyRow | undefined, advance = 0) => ({
  total: Number(row?.total ?? 0),
  requests: Number(row?.requests ?? 0),
  paid: Number(row?.paid ?? 0),
  left: Number(row?.left ?? 0),
  advance,
  late: Number(row?.late ?? 0),
  lateDays: Number(row?.late_days ?? 0),
  undated: Number(row?.undated ?? 0),
})

/**
 * Договоры с деньгами: начислено, оплачено, осталось. Строки «без договора» —
 * только если у таких броней есть сумма; закрытый договор — если по нему были
 * деньги.
 */
export async function financeRows(): Promise<ContractRow[]> {
  const brand = await visibleBrand()
  const db = getDb()
  const [listed, { rows: sums }, advances] = await Promise.all([
    db
      .select({
        contractId: contracts.id,
        number: contracts.number,
        campaignName: contracts.campaignName,
        paymentDate: contracts.paymentDate,
        status: contracts.status,
        advertiserId: advertisers.id,
        kind: advertisers.kind,
        advertiserName: advertisers.name,
        advertiserLogo: advertisers.logo,
        advertiserColor: advertisers.color,
      })
      .from(contracts)
      .innerJoin(advertisers, eq(advertisers.id, contracts.advertiserId))
      .where(brand ? eq(contracts.advertiserId, brand) : undefined)
      .orderBy(asc(advertisers.name), asc(contracts.number)),
    db.execute<
      MoneyRow & {
        contract_id: string | null
        advertiser_id: string | null
        brands: string | null
      }
    >(sql`
      select c.contract_id, ${owner} as advertiser_id,
        string_agg(distinct b.name, ', ') as brands, ${money(todayTashkent())}
      from ${charges} c
      left join contracts k on k.id = c.contract_id
      left join advertisers b on b.id = c.advertiser_id and b.id <> k.advertiser_id
      ${brand ? sql`where ${owner} = ${brand}::uuid` : sql``}
      group by 1, 2`),
    advancesOf(),
  ])

  const rows: ContractRow[] = listed.flatMap(
    ({ status, kind, ...contract }) => {
      const sum = sums.find((s) => s.contract_id === contract.contractId)
      const totals = totalsOf(
        sum,
        Number(advances.get(contract.contractId) ?? 0),
      )
      const shown =
        status === 'active' ||
        totals.total > 0 ||
        advances.has(contract.contractId)
      return shown
        ? [
            {
              ...contract,
              isAgency: kind === 'agency',
              brands: sum?.brands ?? '',
              ...totals,
            },
          ]
        : []
    },
  )

  const loose = sums.filter((s) => !s.contract_id && Number(s.total) > 0)
  if (!loose.length) return rows
  const brands = await db
    .select({
      id: advertisers.id,
      name: advertisers.name,
      logo: advertisers.logo,
      color: advertisers.color,
    })
    .from(advertisers)
  return [
    ...rows,
    ...loose.map((s) => {
      const client = brands.find((b) => b.id === s.advertiser_id)
      return {
        contractId: null,
        isAgency: false,
        brands: '',
        number: null,
        campaignName: '',
        paymentDate: null,
        advertiserId: client?.id ?? null,
        advertiserName: client?.name ?? null,
        advertiserLogo: client?.logo ?? null,
        advertiserColor: client?.color ?? null,
        ...totalsOf(s),
      }
    }),
  ]
}

/**
 * Договор: заказы и одиночные брони с остатком, поступления и куда они ушли.
 * null — договора нет или он чужой: рекламодателю разницы не показываем.
 */
export async function contractFinance(id: string) {
  const brand = await visibleBrand()
  if (!isUuid(id)) return null
  const db = getDb()
  const [contract] = await db
    .select({
      id: contracts.id,
      number: contracts.number,
      campaignName: contracts.campaignName,
      paymentDate: contracts.paymentDate,
      kind: advertisers.kind,
      advertiserName: advertisers.name,
    })
    .from(contracts)
    .innerJoin(advertisers, eq(advertisers.id, contracts.advertiserId))
    .where(
      and(
        eq(contracts.id, id),
        brand ? eq(contracts.advertiserId, brand) : undefined,
      ),
    )
  if (!contract) return null

  const [{ rows }, slots, received, advances] = await Promise.all([
    db.execute<
      MoneyRow & {
        order_id: string | null
        /** Одиночная бронь; у строк заказа — пусто. */
        booking_id: string | null
        number: number
        campaign_name: string
        brand: string | null
        payment_due: string | null
      }
    >(sql`
      select c.order_id, case when c.order_id is null then c.booking_id end as booking_id,
        o.number, o.campaign_name, o.payment_due::text as payment_due, b.name as brand, ${money(todayTashkent())}
      from ${charges} c
      left join orders o on o.id = c.order_id
      left join advertisers b on b.id = o.advertiser_id
      where c.contract_id = ${id}::uuid
      group by 1, 2, 3, 4, 5, 6
      order by o.number desc`),
    bookingsQuery(
      and(eq(bookings.contractId, id), isNull(bookings.orderItemId)),
    )
      .orderBy(asc(bookings.date), asc(bookings.time), asc(bookings.id))
      .then(withDetails),
    listPayments(eq(payments.contractId, id)),
    advancesOf([id]),
  ])
  const { kind, ...head } = contract
  return {
    ...head,
    isAgency: kind === 'agency',
    totals: {
      ...addTotals(rows.map((r) => totalsOf(r))),
      advance: Number(advances.get(id) ?? 0),
    },
    orders: rows.flatMap((r) =>
      r.order_id
        ? [
            {
              id: r.order_id,
              number: Number(r.number),
              campaignName: r.campaign_name,
              brand: r.brand ?? '',
              paymentDue: r.payment_due,
              ...totalsOf(r),
            },
          ]
        : [],
    ),
    slots: slots.map((slot) => ({
      ...slot,
      totals: totalsOf(rows.find((r) => r.booking_id === slot.id)),
    })),
    payments: received,
  }
}

export type ContractFinance = NonNullable<
  Awaited<ReturnType<typeof contractFinance>>
>
