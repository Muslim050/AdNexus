import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { getDb } from '@/db'
import { bookingFacts } from '@/db/schema'
import { attentionItems } from '@/lib/data/attention'
import { deleteBooking, updateBooking } from '@/app/actions/bookings'
import { uploadMaterial } from '@/app/actions/materials'
import { NOT_YOUR_CLIENT } from '@/lib/visibility'
import { createReport } from '@/app/actions/clientReports'
import { listAdvertisers, advertiserOptions } from '@/lib/data/advertisers'
import { reportsOf } from '@/lib/data/clientReports'
import { listContracts } from '@/lib/data/contracts'
import { factsForReport, listFacts } from '@/lib/data/facts'
import { listOrders } from '@/lib/data/orders'
import { listPlans } from '@/lib/data/plans'
import { workday } from '@/lib/data/today'
import { addDays, todayTashkent } from '@/lib/week'
import { ALL, cabinet, hides, ids, market, openFile } from './db/market'
import {
  as,
  assign,
  bookingForm,
  bookingRow,
  changesNothing,
  file,
  format,
  formData,
  person,
  setupStand,
  single,
  succeeded,
} from './db/stand'

/* Менеджер видит деньги только своих клиентов: чей договор — того и деньги. */

type Person = Awaited<ReturnType<typeof person>>
let admin: Person
let viewer: Person
setupStand(async () => {
  admin = await person('admin')
  viewer = await person('viewer')
})

const today = todayTashkent()

/** За бренд отвечает один менеджер, за агентство А — другой, за Б — никто. */
async function shared() {
  const sold = await market(admin)
  const [brandLead, agencyLead] = [
    await person('manager'),
    await person('manager'),
  ]
  await assign(sold.cola, brandLead)
  await assign(sold.a, agencyLead)
  await assign(sold.b, null)
  return {
    ...sold,
    brandLead,
    agencyLead,
    sales: [sold.own, sold.viaA, sold.viaB],
  }
}

/** Разделы, куда ходят только сотрудники. */
const office = (user: Person, sales: { contractId: string }[]) =>
  as(user, async () => ({
    contracts: await listContracts(),
    today: await workday(),
    facts: await listFacts({ page: 1 }),
    excel: await factsForReport({}),
    byContract: await Promise.all(
      sales.map((s) => factsForReport({ contractId: s.contractId })),
    ),
    reports: await Promise.all(
      sales.map((s) => reportsOf({ contractId: s.contractId })),
    ),
  }))

describe('кабинет менеджера', () => {
  it('ответственный за бренд: слоты все, условия агентств скрыты', async () => {
    const { brandLead, a, b, own, viaA, viaB, sales } = await shared()
    const seen = await cabinet(brandLead, sales)
    hides(seen, [
      ...viaA.terms,
      ...viaB.terms,
      JSON.stringify(a.name),
      JSON.stringify(b.name),
    ])

    // Публикации видны все: кто, когда и с каким статусом.
    const shown = new Map(seen.list.rows.map((r) => [r.id, r]))
    for (const s of sales) assert.ok(s.slots.every((id) => shown.has(id)))
    const foreign = shown.get(viaA.post.id)
    assert.equal(foreign?.moneyHidden, true)
    assert.equal(foreign?.masked, false)
    assert.equal(foreign?.campaignName, viaA.post.campaignName)
    assert.equal(foreign?.status, 'sent')
    assert.ok(foreign?.advertiserName && foreign.fact)
    const mine = shown.get(own.post.id)
    assert.equal(mine?.moneyHidden, false)
    assert.equal(Number(mine?.amount), 1_234_567)
    assert.equal(mine?.payments.length, 1)

    // Итоги — по своим: по разнице чужих сумм не узнать.
    const { stats } = seen.orders
    assert.equal(stats.total, 1_234_567 + 500_000)
    assert.equal(stats.paid, 777)
    assert.equal(stats.remaining, 1_234_567 + 500_000 - 777)
    assert.ok(stats.events >= 6)
    assert.deepEqual(ids(seen.plans.rows), [own.plan.id])
    assert.equal(seen.plans.total, 1)
    assert.deepEqual(
      seen.cards.map((c) => c?.id),
      [own.plan.id, undefined, undefined],
    )
    assert.deepEqual(
      seen.contracts.map((c) => c?.id),
      [own.contractId, undefined, undefined],
    )
    assert.deepEqual(
      seen.finance.map((r) => r.contractId),
      [own.contractId],
    )
    assert.deepEqual(ids(seen.options), [own.contractId])
    assert.equal(seen.payments.length, 1)
  })

  it('ответственный за агентство видит его суммы, но не самого бренда', async () => {
    const { agencyLead, own, viaA, viaB, sales } = await shared()
    const seen = await cabinet(agencyLead, sales)
    hides(seen, [...own.terms, ...viaB.terms])
    assert.equal(seen.orders.stats.total, 7_654_321 + 500_000)
    assert.deepEqual(ids(seen.plans.rows), [viaA.plan.id])
    assert.equal(seen.contracts[1]?.id, viaA.contractId)
    const post = seen.list.rows.find((r) => r.id === viaA.post.id)
    assert.equal(Number(post?.amount), 7_654_321)
  })

  it('клиент без ответственного и менеджер без клиентов — сумм нет', async () => {
    const { own, viaA, viaB, sales } = await shared()
    const seen = await cabinet(await person('manager'), sales)
    hides(seen, [...own.terms, ...viaA.terms, ...viaB.terms])
    assert.ok(seen.orders.stats.events >= 6)
    assert.equal(seen.orders.stats.total, 0)
    assert.equal(seen.orders.stats.paid, 0)
    for (const empty of [seen.plans.rows, seen.finance, seen.payments]) {
      assert.deepEqual(empty, [])
    }
  })

  it('бронь без договора — деньги ответственного за бренд', async () => {
    const { brandLead, agencyLead, cola } = await shared()
    const loose = await single(cola, (await format()).id, {
      contractId: null,
      amount: '3141592',
      status: 'active',
    })
    const own = await cabinet(brandLead, [])
    const row = own.list.rows.find((r) => r.id === loose.id)
    assert.equal(Number(row?.amount), 3_141_592)
    assert.ok(own.finance.some((r) => !r.contractId && r.total === 3_141_592))
    const other = await cabinet(agencyLead, [])
    hides(other, ['3141592'])
    assert.equal(other.orders.stats.total, 7_654_321 + 500_000)
  })

  it('admin и наблюдатель видят всё', async () => {
    const { own, viaA, viaB, sales } = await shared()
    for (const who of [admin, viewer]) {
      const seen = await cabinet(who, sales)
      const json = JSON.stringify(seen)
      for (const s of [own, viaA, viaB]) {
        for (const term of s.terms) assert.ok(json.includes(term), term)
      }
      assert.ok(seen.cards.every(Boolean) && seen.contracts.every(Boolean))
    }
  })

  it('поиск не подтверждает чужой договор и комментарий', async () => {
    const { brandLead, agencyLead, mark, viaA } = await shared()
    const find = (user: Person, q: string) =>
      as(user, async () => {
        const list = await listOrders({ ...ALL, q })
        const plans = await listPlans({ q, page: 1 })
        return [list.total, list.counts.all, list.stats.events, plans.total]
      })
    for (const secret of [`НОМЕР-${mark}-А`, `КОММЕНТАРИЙ-${mark}-А`]) {
      assert.deepEqual(await find(brandLead, secret), [0, 0, 0, 0], secret)
      assert.ok((await find(agencyLead, secret))[0] > 0, secret)
    }
    assert.equal((await find(brandLead, viaA.post.campaignName))[0], 1)
  })
})

describe('разделы сотрудников', () => {
  it('договоры, стыковка, рабочий день и отчёты — без чужих условий', async () => {
    const { brandLead, cola, a, own, viaA, viaB, sales } = await shared()
    // Сегодняшняя и вышедшая публикации по своему и чужому договору.
    for (const contract of [cola.contract, a.contract]) {
      const buyer = { id: cola.id, contract }
      await single(buyer, (await format()).id, {
        date: today,
        // Поздно вечером: к моменту проверки она ещё впереди.
        time: '23:59',
        amount: '271828',
      })
      const past = await single(buyer, (await format()).id, {
        date: addDays(today, -1),
      })
      await getDb()
        .insert(bookingFacts)
        .values({ bookingId: past.id, outcome: 'published', createdBy: 'т' })
      succeeded(
        await as(admin, () =>
          createReport(
            {},
            formData({
              requestKey: crypto.randomUUID(),
              days: '90',
              note: '',
              contractId: contract.id,
            }),
          ),
        ),
      )
    }
    const seen = await office(brandLead, sales)
    const secrets = [...viaA.terms, ...viaB.terms, JSON.stringify(a.name)]
    for (const [where, answer] of Object.entries(seen)) {
      const json = JSON.stringify(answer)
      for (const s of secrets) assert.ok(!json.includes(s), `${where}: ${s}`)
    }
    assert.deepEqual(ids(seen.contracts.map((r) => r.contract)), [
      own.contractId,
    ])
    assert.deepEqual(
      seen.reports.map((r) => r.length),
      [1, 0, 0],
    )
    // Строки на месте: у чужой — без сумм, у своей — с ними.
    const amounts = (contractHidden: boolean) =>
      seen.today.rows
        .filter((r) => r.advertiserId === cola.id)
        .filter((r) => r.moneyHidden === contractHidden)
        .map((r) => Number(r.amount))
    assert.deepEqual(amounts(true), [0])
    assert.deepEqual(amounts(false), [271828])
    const passed = (rows: { advertiserId: string | null }[]) =>
      rows.filter((r) => r.advertiserId === cola.id).length
    assert.equal(passed(seen.facts.rows), 2)
    assert.equal(passed(seen.excel.rows), 2)
    // Фильтром по чужому договору и агентству его публикаций не узнать.
    const byAgency = (who: Person) =>
      as(who, () => factsForReport({ advertiserId: a.id }))
    assert.equal((await byAgency(brandLead)).rows.length, 0)
    assert.equal((await byAgency(viewer)).rows.length, 1)
    assert.deepEqual(
      seen.byContract.map((r) => r.rows.length),
      [1, 0, 0],
    )

    const everything = await office(viewer, sales)
    assert.deepEqual(
      everything.reports.map((r) => r.length),
      [1, 1, 0],
    )
    assert.ok(everything.contracts.length >= 3)
  })

  it('в списках клиентов отмечены свои', async () => {
    const { brandLead, cola, a, b } = await shared()
    const own = (rows: { id: string; own: boolean }[]) =>
      [cola, a, b].map((c) => rows.find((r) => r.id === c.id)?.own)
    for (const read of [listAdvertisers, advertiserOptions]) {
      assert.deepEqual(own(await as(brandLead, read)), [true, false, false])
      assert.deepEqual(own(await as(admin, read)), [true, true, true])
    }
  })

  it('скан чужого договора не открыть, материал — можно', async () => {
    const { brandLead, agencyLead, viaA } = await shared()
    const { contract, material, screenshot } = viaA.files
    assert.equal(await openFile(brandLead, contract), 403)
    for (const who of [agencyLead, admin, viewer]) {
      assert.equal(await openFile(who, contract), 200)
    }
    for (const path of [material, screenshot]) {
      assert.equal(await openFile(brandLead, path), 200, path)
    }
  })
})

describe('публикация по чужому договору', () => {
  it('ответственный за бренд её не меняет, за агентство — меняет', async () => {
    const { brandLead, agencyLead, cola, a } = await shared()
    const via = await single(
      { id: cola.id, contract: a.contract },
      (await format()).id,
      // Менеджер в самой брони прав не даёт.
      { managerId: brandLead.id },
    )
    const edit = () =>
      updateBooking({}, bookingForm(via, { campaignName: 'Моя' }))
    const upload = formData({
      bookingId: via.id,
      file: JSON.stringify(file()),
    })
    for (const act of [
      edit,
      () => deleteBooking(via.id),
      () => uploadMaterial({}, upload),
    ]) {
      const state = await as(brandLead, () => changesNothing(act))
      assert.deepEqual(state, { error: NOT_YOUR_CLIENT })
    }
    // Бренд — чужой, договор — своего агентства.
    succeeded(await as(agencyLead, edit))
    assert.equal((await bookingRow(via.id)).campaignName, 'Моя')
    succeeded(await as(agencyLead, () => uploadMaterial({}, upload)))
    succeeded(await as(agencyLead, () => deleteBooking(via.id)))
  })

  it('в «ждёт внимания» попадают только свои', async () => {
    const { brandLead, agencyLead, cola, a, own, viaA } = await shared()
    // Заявки из `sale` — со статусом «Отправлен» и уже с фактом.
    const counts = async (who: Person) => {
      const items = await as(who, attentionItems)
      return ['request', 'review', 'fact'].map(
        (kind) => items.find((i) => i.kind === kind)?.count,
      )
    }
    assert.ok(own.post.status === 'sent' && viaA.post.status === 'sent')
    assert.deepEqual(await counts(brandLead), [1, 0, 0])
    await single({ id: cola.id, contract: a.contract }, (await format()).id, {
      date: addDays(today, -1),
    })
    assert.deepEqual(await counts(brandLead), [1, 0, 0])
    assert.deepEqual(await counts(agencyLead), [1, 0, 1])
    const { rows } = await as(brandLead, workday)
    assert.ok(rows.every((r) => !r.moneyHidden || !r.reasons.length))
  })
})
