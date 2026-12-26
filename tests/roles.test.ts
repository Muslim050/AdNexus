import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { eq } from 'drizzle-orm'
import { getDb } from '@/db'
import { advertisers, bookingMaterials } from '@/db/schema'
import { createAdvertiser } from '@/app/actions/advertisers'
import { POST } from '@/app/api/files/upload/route'
import { advertiserOptions, listAdvertisers } from '@/lib/data/advertisers'
import { attentionItems } from '@/lib/data/attention'
import {
  bookingsBetween,
  feedBookings,
  listedBookings,
  managerOptions,
} from '@/lib/data/bookings'
import { listChannels } from '@/lib/data/channels'
import { reportsOf } from '@/lib/data/clientReports'
import { contractOptions, listContracts } from '@/lib/data/contracts'
import { factsForReport, listFacts } from '@/lib/data/facts'
import { contractFinance, financeRows } from '@/lib/data/finance'
import { formatOptions, formatPrices, listFormats } from '@/lib/data/formats'
import { orderCatalog } from '@/lib/data/orderCatalog'
import { listOrders } from '@/lib/data/orders'
import { listPackages } from '@/lib/data/packages'
import { listPayments } from '@/lib/data/payments'
import { listPlans, orderPlan } from '@/lib/data/plans'
import { listStaff } from '@/lib/data/staff'
import { workday } from '@/lib/data/today'
import type { Role } from '@/lib/roles'
import { addDays, todayTashkent } from '@/lib/week'
import { ALL, cabinet, market, openFile } from './db/market'
import {
  as,
  day,
  file,
  forbidden,
  format,
  formData,
  person,
  setupStand,
  single,
  succeeded,
} from './db/stand'

/* Директор, финансы и редактор: что приходит им с сервера. */

type Person = Awaited<ReturnType<typeof person>>
let admin: Person
const staff = {} as Record<Role, Person>
setupStand(async () => {
  admin = await person('admin')
  for (const role of ['director', 'finance', 'editor', 'viewer'] as const) {
    staff[role] = await person(role)
  }
})

const today = todayTashkent()

const upload = async (user: Person, folder: string) =>
  (
    await as(user, () =>
      POST(
        new Request('http://x/api/files/upload', {
          method: 'POST',
          body: JSON.stringify({
            type: 'blob.generate-client-token',
            payload: {
              pathname: `${folder}/file.png`,
              multipart: false,
              clientPayload: null,
            },
          }),
        }),
      ),
    )
  ).status

describe('редактор', () => {
  it('видит публикации, но ни одной суммы, договора и заказа', async () => {
    const { own, viaA, viaB, a } = await market(admin)
    const sales = [own, viaA, viaB]
    // Сегодняшняя — для «Рабочего дня», вчерашняя — для стыковки.
    for (const n of [0, -1]) {
      await single({ id: a.id, contract: a.contract }, (await format()).id, {
        date: addDays(today, n),
        amount: '271828',
        comment: 'СЕКРЕТ-комментарий',
      })
    }
    const seen = await as(staff.editor, async () => ({
      calendar: await bookingsBetween(day(0), day(0)),
      list: await listedBookings(day(0), day(0)),
      feed: await feedBookings(today, 20, 20),
      today: await workday(),
      facts: await listFacts({ page: 1 }),
      excel: await factsForReport({}),
      byContract: await factsForReport({ contractId: viaA.contractId }),
      contracts: await contractOptions(),
      advertisers: await advertiserOptions(),
    }))
    const secrets = [
      ...sales.flatMap((s) => s.terms),
      '271828',
      'СЕКРЕТ-комментарий',
    ]
    for (const [where, answer] of Object.entries(seen)) {
      const json = JSON.stringify(answer)
      for (const s of secrets) assert.ok(!json.includes(s), `${where}: ${s}`)
    }
    const shown = new Map(seen.list.rows.map((r) => [r.id, r]))
    for (const { post } of sales) {
      const row = shown.get(post.id)
      assert.equal(row?.moneyHidden, true)
      assert.equal(row?.masked, false)
      assert.equal(row?.campaignName, post.campaignName)
      assert.ok(row?.fact)
    }
    assert.ok(seen.today.rows.length > 0 && seen.facts.rows.length > 0)
    assert.deepEqual(seen.contracts, [])
    assert.deepEqual(seen.byContract.rows, [])
  })

  it('цен форматов не получает, остальные — получают', async () => {
    const { id } = await format()
    const prices = async (who: Person) =>
      (await as(who, formatOptions)).find((f) => f.id === id)
    const hidden = await prices(staff.editor)
    assert.deepEqual(hidden?.prices, [])
    assert.equal(hidden?.pricePerImpression, '0')
    for (const role of ['director', 'finance', 'viewer'] as const) {
      assert.ok((await prices(staff[role]))!.prices.length > 0, role)
    }
  })

  it('разделы с деньгами, клиентами и прайсом закрыты на сервере', async () => {
    const { own } = await market(admin)
    const { id } = await format()
    const closed: (() => Promise<unknown>)[] = [
      () => listOrders(ALL),
      () => listPlans({ page: 1 }),
      () => orderPlan(own.plan.id),
      () => financeRows(),
      () => contractFinance(own.contractId),
      () => listPayments(undefined),
      () => reportsOf({ contractId: own.contractId }),
      () => listContracts(),
      () => listAdvertisers(),
      () => listFormats(),
      () => listPackages(),
      () => listChannels(),
      () => formatPrices(id),
      () => orderCatalog(),
      () => managerOptions(),
      () => listStaff(),
    ]
    for (const read of closed) await forbidden(staff.editor, read)
  })

  it('скан договора не открыть, даже заменённый; материал — можно', async () => {
    const { own } = await market(admin)
    assert.equal(await openFile(staff.editor, own.files.contract), 403)
    assert.equal(await openFile(staff.editor, 'contracts/old-scan.pdf'), 403)
    assert.equal(await openFile(staff.editor, own.files.material), 200)
    for (const role of ['director', 'finance'] as const) {
      assert.equal(await openFile(staff[role], own.files.contract), 200, role)
    }
  })

  it('видит, что ждёт его: материал и факт, а не заявки', async () => {
    const { cola } = await market(admin)
    const soon = await single(cola, (await format()).id, {
      date: addDays(today, 1),
      status: 'sent',
    })
    await getDb()
      .insert(bookingMaterials)
      .values({ bookingId: soon.id, version: 1, file: file(), createdBy: 'т' })
    const past = await single(cola, (await format()).id, {
      date: addDays(today, -1),
    })
    const reasons = async (who: Person) =>
      (await as(who, workday)).rows
        .find((r) => r.id === soon.id)
        ?.reasons.map((r) => r.label)
    assert.deepEqual(await reasons(staff.editor), ['На согласовании'])
    assert.deepEqual(await reasons(staff.director), [
      'Новая заявка',
      'На согласовании',
    ])

    const bell = async (who: Person) =>
      (await as(who, attentionItems)).map((i) => i.kind)
    assert.deepEqual(await bell(staff.editor), [
      'material',
      'review',
      'fact',
      'statReturned',
    ])
    // Менеджер данных материалы не согласует, зато проверяет показы.
    assert.deepEqual(await bell(await person('data')), [
      'fact',
      'stat',
      'statReturned',
    ])
    const counts = (await as(staff.editor, attentionItems)).map((i) => i.count)
    assert.ok(counts[1] >= 1 && counts[2] >= 1, `${counts} ${past.id}`)
    // Директору — всё, и допуск, который снимает только он и admin.
    const all = await bell(staff.director)
    assert.equal(all.length, 9)
    assert.ok(all.includes('clearance'))
    // Финансам — только просрочки, наблюдателю делать нечего.
    assert.deepEqual(await bell(staff.finance), ['overdue'])
    assert.deepEqual(await bell(staff.viewer), [])
  })
})

describe('директор и финансы', () => {
  it('видят деньги всех клиентов', async () => {
    const { own, viaA, viaB } = await market(admin)
    const sales = [own, viaA, viaB]
    for (const role of ['director', 'finance'] as const) {
      const seen = await cabinet(staff[role], sales)
      const json = JSON.stringify(seen)
      for (const s of sales) {
        for (const term of s.terms) assert.ok(json.includes(term), term)
      }
      assert.ok(seen.cards.every(Boolean) && seen.contracts.every(Boolean))
    }
  })

  it('сотрудников и роли видит только admin', async () => {
    for (const role of ['director', 'finance', 'viewer'] as const) {
      await forbidden(staff[role], () => listStaff())
    }
    assert.ok((await as(admin, listStaff)).length > 0)
  })

  it('вести бронь можно поручить директору, но не финансам и редактору', async () => {
    const roles = (await as(admin, managerOptions)).map((m) => m.role)
    assert.ok(roles.includes('director'))
    for (const role of ['finance', 'editor', 'viewer'] as const) {
      assert.ok(!roles.includes(role), role)
    }
  })

  it('клиент от директора ждёт ответственного, присланный не учитываем', async () => {
    const manager = await person('manager')
    const lead = async (user: Person) => {
      const name = `Клиент ${crypto.randomUUID()}`
      succeeded(
        await as(user, () =>
          createAdvertiser(
            {},
            formData({
              name,
              status: 'active',
              color: '#0E7745',
              managerId: manager.id,
            }),
          ),
        ),
      )
      const [row] = await getDb()
        .select()
        .from(advertisers)
        .where(eq(advertisers.name, name))
      return row.managerId
    }
    assert.equal(await lead(staff.director), null)
    assert.equal(await lead(admin), manager.id)
    const other = await person('manager')
    assert.equal(await lead(other), other.id)
  })
})

describe('загрузка файлов', () => {
  it('в папку пускает право на то, что в ней лежит', async () => {
    process.env.BLOB_READ_WRITE_TOKEN = 'vercel_blob_rw_test_secret'
    const every = [
      'contracts',
      'bookings',
      'formats',
      'logos',
      'facts',
      'costs',
    ]
    const { cola, a } = await market(admin)
    const people: [Person, string[]][] = [
      [admin, every],
      [staff.director, every],
      [await person('manager'), every.filter((f) => f !== 'costs')],
      [staff.finance, ['costs']],
      [staff.editor, ['bookings', 'facts']],
      [staff.viewer, []],
      [cola.user, ['bookings']],
      [a.user, []],
    ]
    for (const [user, folders] of people) {
      for (const folder of every) {
        assert.equal(
          await upload(user, folder),
          folders.includes(folder) ? 200 : 400,
          `${user.role}: ${folder}`,
        )
      }
    }
  })
})
