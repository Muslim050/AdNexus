import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { eq, sql } from 'drizzle-orm'
import { getDb } from '@/db'
import { agencyBrands, bookingFacts, clientReports } from '@/db/schema'
import { createReport, revokeReport } from '@/app/actions/clientReports'
import { deleteFact, saveFact } from '@/app/actions/facts'
import { cancelOrder } from '@/app/actions/orders'
import { GET } from '@/app/api/report/[id]/[key]/[file]/route'
import { MAX_REPORT_ROWS } from '@/lib/clientReport'
import {
  REPORTS_PAGE_SIZE,
  listReports,
  publicReport,
  reportPreview,
  reportsOf,
  type ReportTarget,
} from '@/lib/data/clientReports'
import { contractFinance } from '@/lib/data/finance'
import { encodeSession, sign } from '@/lib/token'
import {
  agency,
  as,
  assign,
  brand,
  changesNothing,
  day,
  during,
  file,
  forbidden,
  format,
  formData,
  pay,
  person,
  placed,
  publish,
  service,
  setupStand,
  single,
  slot,
  succeeded,
} from './db/stand'
import { deleted } from './stubs/blob'
import { revalidated } from './stubs/cache'

type Brand = Awaited<ReturnType<typeof brand>>
let manager: Awaited<ReturnType<typeof person>>
let viewer: typeof manager
let client: Brand

setupStand(async () => {
  manager = await person('manager')
  viewer = await person('viewer')
  client = await brand()
})

const form = (target: Record<string, string>, more = {}) =>
  formData({
    requestKey: crypto.randomUUID(),
    days: '90',
    note: '',
    ...target,
    ...more,
  })
const create = (fd: FormData) => as(manager, () => createReport({}, fd))
const list = (own: Brand) =>
  as(manager, () => reportsOf({ contractId: own.contract.id }))
/** Как адрес читает страница: /report/id/ключ. */
const openHref = (href: string) => {
  const [, , id, key] = href.split('/')
  return publicReport(id, key)
}
/** Бренд с одной бронью и отчётом по ней. */
async function reported(more = {}) {
  const own = await brand()
  const booking = await single(own, (await format()).id, { amount: '500000' })
  succeeded(await create(form({ contractId: own.contract.id }, more)))
  const [report] = await list(own)
  return { own, booking, report }
}

describe('reportPreview', () => {
  const look = (who: typeof manager, id = '') =>
    as(who, () => reportPreview(id))

  it('совпадает с отчётом, который создадут по этому заказу', async () => {
    const own = await brand()
    const plan = await placed(own, manager, [
      slot(await format(), day(2)),
      service(await format({ kind: 'service' })),
    ])
    const { order, preview } = await changesNothing(() =>
      look(manager, plan.id.toUpperCase()),
    )
    assert.equal(order?.id, plan.id)
    assert.ok(preview?.state === 'ready')
    succeeded(await create(form({ orderId: plan.id }, { withMoney: 'on' })))
    const [report] = await as(manager, () => reportsOf({ orderId: plan.id }))
    const { data } = (await openHref(report.href))!
    assert.deepEqual({ ...preview.data, takenAt: '' }, { ...data, takenAt: '' })
  })

  it('без выбора — самый новый заказ', async () => {
    const own = await brand()
    await placed(own, manager, [slot(await format(), day(3))])
    const last = await placed(own, manager, [slot(await format(), day(3))])
    const { options, order } = await look(viewer)
    assert.equal(order?.id, last.id)
    assert.equal(options[0].id, last.id)
  })

  it('чужой заказ менеджеру не виден, мусор — «не найден»', async () => {
    const own = await brand()
    const plan = await placed(own, manager, [slot(await format(), day(4))])
    await assign(own, await person('manager'))
    assert.equal((await look(viewer, plan.id)).order?.id, plan.id)
    for (const id of [plan.id, crypto.randomUUID(), 'мусор']) {
      const { options, order, preview } = await look(manager, id)
      assert.deepEqual([order, preview], [null, null])
      assert.ok(!options.some((o) => o.id === plan.id))
    }
    await forbidden(await person('editor'), () => reportPreview(plan.id))
    await forbidden(await person('advertiser', own.id), () =>
      reportPreview(plan.id),
    )
  })

  it('только заявки — показывать нечего; 301 строка — слишком длинный', async () => {
    const own = await brand()
    const plan = await placed(own, manager, [slot(await format(), day(5))])
    const mine = sql`order_item_id in (select i.id from order_items i where i.order_id = ${plan.id}::uuid)`
    await getDb().execute(
      sql`insert into bookings (date, time, format_id, status, amount, advertiser_id, contract_id, campaign_name, created_by, order_item_id)
        select b.date + n, b.time, b.format_id, b.status, b.amount, b.advertiser_id, b.contract_id, b.campaign_name, b.created_by, b.order_item_id
        from bookings b, generate_series(1, ${MAX_REPORT_ROWS}::int) n where ${mine}`,
    )
    assert.deepEqual((await look(manager, plan.id)).preview, {
      state: 'long',
      rows: MAX_REPORT_ROWS + 1,
    })
    await getDb().execute(
      sql`update bookings set status = 'sent' where ${mine}`,
    )
    assert.deepEqual((await look(manager, plan.id)).preview, { state: 'empty' })
  })
})

describe('createReport', () => {
  it('суммы сходятся с «Финансами»', async () => {
    const own = await brand()
    const alone = await single(own, (await format()).id, { amount: '300000' })
    await pay(alone.id, '100000')
    await placed(own, manager, [
      slot(await format(), day(0)),
      service(await format({ kind: 'service' })),
    ])
    const target = { contractId: own.contract.id }
    succeeded(await create(form(target, { withMoney: 'on' })))
    const [report] = await list(own)
    const { data } = (await openHref(report.href))!
    const { totals } = (await as(manager, () =>
      contractFinance(own.contract.id),
    ))!
    assert.deepEqual(data.money, {
      total: totals.total,
      paid: totals.paid,
      left: totals.left,
    })
    assert.deepEqual([data.publications.length, data.services.length], [2, 1])
  })

  it('заявка в суммы не входит: «Начислено» минус заявки', async () => {
    const own = await brand()
    await single(own, (await format()).id, { amount: '300000' })
    await single(own, (await format()).id, { amount: '7', status: 'sent' })
    const target = { contractId: own.contract.id }
    succeeded(await create(form(target, { withMoney: 'on' })))
    const { data } = (await openHref((await list(own))[0].href))!
    const { totals } = (await as(manager, () =>
      contractFinance(own.contract.id),
    ))!
    assert.equal(data.money?.total, totals.total - totals.requests)
    assert.equal(data.money?.left, 300_000)
  })

  it('без галочки сумм нет ни в снимке, ни в списке', async () => {
    const { report } = await reported()
    const { data } = (await openHref(report.href))!
    assert.doesNotMatch(JSON.stringify(data), /money|amount|500000/)
    assert.equal(report.withMoney, false)
    assert.equal((await reported({ withMoney: 'on' })).report.withMoney, true)
  })

  it('отчёт по заказу — только его строки, без чужих броней', async () => {
    const own = await brand()
    await single(own, (await format()).id)
    const plan = await placed(own, manager, [slot(await format(), day(1))])
    succeeded(await create(form({ orderId: plan.id })))
    const [report] = await as(manager, () => reportsOf({ orderId: plan.id }))
    const { data } = (await openHref(report.href))!
    assert.equal(data.publications.length, 1)
    assert.equal(data.publications[0].date, day(1))
    // Заказ отменили — отчёт остаётся у договора и открывается.
    succeeded(
      await as(manager, () =>
        cancelOrder(plan.id, {
          items: plan.items.map((i) => i.id),
          done: [],
          paid: [],
        }),
      ),
    )
    assert.equal((await list(own)).length, 1)
    assert.ok(await openHref(report.href))
  })

  it('пусто, только заявки, неверные поля и чужой id — отказ', async () => {
    const own = await brand()
    await single(own, (await format()).id, { status: 'sent' })
    const contractId = own.contract.id
    const refuse = async (target: Record<string, string>, more = {}) =>
      changesNothing(() => create(form(target, more)))
    assert.match((await refuse({ contractId })).error ?? '', /нет публикаций/)
    assert.match(
      (await refuse({ contractId: crypto.randomUUID() })).error ?? '',
      /не найден/,
    )
    assert.match((await refuse({ orderId: 'мусор' })).error ?? '', /не найден/)
    const { errors } = await refuse(
      { contractId },
      { from: '2027-02-30', to: 'x', days: '9999' },
    )
    assert.deepEqual(Object.keys(errors ?? {}).sort(), ['days', 'from', 'to'])
    const back = await refuse(
      { contractId },
      { from: '2027-02-02', to: '2027-02-01' },
    )
    assert.match(back.errors?.to ?? '', /раньше/)
  })

  it('300 строк помещается, 301 — нет', async () => {
    const own = await brand()
    const first = await single(own, (await format()).id)
    // Копии первой брони на следующие дни — одним запросом.
    const copies = (from: number, to: number) =>
      getDb().execute(sql`
        insert into bookings (date, time, format_id, status, amount, advertiser_id, contract_id, campaign_name, created_by)
        select b.date + n, b.time, b.format_id, b.status, b.amount, b.advertiser_id, b.contract_id, b.campaign_name, b.created_by
        from bookings b, generate_series(${from}::int, ${to}::int) n where b.id = ${first.id}::uuid`)
    await copies(1, MAX_REPORT_ROWS - 1)
    const target = { contractId: own.contract.id }
    succeeded(await create(form(target)))
    await copies(MAX_REPORT_ROWS, MAX_REPORT_ROWS)
    const { error } = await changesNothing(() => create(form(target)))
    assert.match(error ?? '', /301 строк/)
  })

  it('повтор с тем же ключом второй отчёт не создаёт', async () => {
    const { own } = await reported()
    const fd = form({ contractId: own.contract.id })
    const both = await Promise.all([create(fd), create(fd)])
    both.forEach(succeeded)
    succeeded(await create(fd))
    assert.equal((await list(own)).length, 2)
  })

  it('тот же ключ, но другие поля — не успех: в отчёте прежние', async () => {
    const own = await brand()
    await single(own, (await format()).id)
    const target = {
      contractId: own.contract.id,
      requestKey: crypto.randomUUID(),
    }
    succeeded(await create(form(target, { withMoney: 'on' })))
    for (const more of [
      {},
      { withMoney: 'on', from: '2020-01-01' },
      { withMoney: 'on', note: 'новое' },
      { withMoney: 'on', days: '30' },
    ]) {
      const { error } = await changesNothing(() => create(form(target, more)))
      assert.match(error ?? '', /уже создан/)
    }
    succeeded(await create(form(target, { withMoney: 'on' })))
  })

  it('двое сразу получают разные версии; у периода счёт свой', async () => {
    const { own } = await reported()
    const target = { contractId: own.contract.id }
    const both = await during(
      (tx) =>
        tx.query('select 1 from contracts where id = $1 for update', [
          own.contract.id,
        ]),
      () => Promise.all([create(form(target)), create(form(target))]),
      2,
    )
    both.forEach(succeeded)
    succeeded(await create(form(target, { from: '2020-01-01' })))
    // Тот же договор, id прописными — версия продолжает счёт.
    succeeded(await create(form({ contractId: own.contract.id.toUpperCase() })))
    assert.deepEqual(
      (await list(own)).map((r) => r.version).sort(),
      [1, 1, 2, 3, 4],
    )
  })

  it('создают и отзывают только admin и manager', async () => {
    const { own, report } = await reported()
    for (const who of [viewer, own.user]) {
      await forbidden(who, () =>
        createReport({}, form({ contractId: own.contract.id })),
      )
      await forbidden(who, () => revokeReport(report.id))
    }
    // Список в кабинете — сотрудникам.
    const target = { contractId: own.contract.id }
    assert.equal((await as(viewer, () => reportsOf(target))).length, 1)
    await forbidden(own.user, () => reportsOf(target))
  })
})

describe('отчёт агентству', () => {
  const read = async (target: ReportTarget) => {
    succeeded(await create(form({ ...target })))
    const [report] = await as(manager, () => reportsOf(target))
    return (await openHref(report.href))!.data
  }

  it('по договору — бренд у каждой строки, по заказу — бренд и агентство', async () => {
    const [media, cola, fanta] = [await agency(), await brand(), await brand()]
    await getDb()
      .insert(agencyBrands)
      .values(
        [cola, fanta].map((b) => ({
          agencyId: media.id,
          brandId: b.id,
          startDate: '2020-01-01',
          createdBy: 'тест',
        })),
      )
    const plan = await placed(
      { id: cola.id, contract: media.contract },
      manager,
      [slot(await format(), day(1))],
    )
    await placed({ id: fanta.id, contract: media.contract }, manager, [
      service(await format({ kind: 'service' }), day(2)),
    ])

    const whole = await read({ contractId: media.contract.id })
    assert.equal(whole.advertiser, media.name)
    assert.equal(whole.agency, undefined)
    assert.deepEqual(
      whole.publications.map((p) => p.brand),
      [cola.name],
    )
    assert.deepEqual(
      whole.services.map((s) => s.brand),
      [fanta.name],
    )

    const order = await read({ orderId: plan.id })
    assert.equal(order.advertiser, cola.name)
    assert.equal(order.agency, media.name)
    assert.ok(!('brand' in order.publications[0]))
  })

  it('у бренда со своим договором ни агентства, ни подписей', async () => {
    const own = await brand()
    const plan = await placed(own, manager, [slot(await format(), day(1))])
    const targets: ReportTarget[] = [
      { contractId: own.contract.id },
      { orderId: plan.id },
    ]
    for (const target of targets) {
      const data = await read(target)
      assert.equal(data.advertiser, own.name)
      assert.ok(!('agency' in data) && !('brand' in data.publications[0]))
    }
  })
})

describe('ссылка', () => {
  it('открывается без входа только со своим ключом', async () => {
    const [a, b] = [await reported(), await reported()]
    const [, , id, key] = a.report.href.split('/')
    assert.ok(await publicReport(id, key))
    const otherKey = b.report.href.split('/')[3]
    const session = encodeSession({ sub: id, role: 'admin' }).split('.')[1]
    for (const wrong of ['', 'x', otherKey, `${key}x`, sign(id), session]) {
      assert.equal(await publicReport(id, wrong), null, wrong)
    }
    assert.equal(await publicReport('мусор', key), null)
  })

  it('отозванная и истёкшая не открываются, новая версия — да', async () => {
    const { own, report } = await reported()
    succeeded(await create(form({ contractId: own.contract.id })))
    succeeded(await as(manager, () => revokeReport(report.id)))
    assert.equal(await openHref(report.href), null)
    const again = await changesNothing(() =>
      as(manager, () => revokeReport(report.id)),
    )
    assert.match(again.error ?? '', /уже отозвали/)

    const fresh = (await list(own)).find((r) => r.version === 2)!
    assert.ok(await openHref(fresh.href))
    await getDb()
      .update(clientReports)
      .set({ expiresAt: new Date(Date.now() - 1) })
      .where(eq(clientReports.id, fresh.id))
    assert.equal(await openHref(fresh.href), null)
  })

  it('срок — столько дней, сколько выбрали', async () => {
    const { report } = await reported({ days: '30' })
    const days =
      (Date.parse(report.expiresAt) - Date.parse(report.createdAt)) / 86_400_000
    assert.ok(Math.abs(days - 30) < 0.01, String(days))
  })
})

describe('снимок и скриншоты', () => {
  const shot = async (bookingId: string) => {
    await publish(bookingId)
    const screenshot = {
      ...file(),
      pathname: `facts/${bookingId}.png`,
      contentType: 'image/png',
    }
    await getDb()
      .update(bookingFacts)
      .set({ screenshot })
      .where(eq(bookingFacts.bookingId, bookingId))
    return screenshot.pathname
  }
  const read = async (href: string, n: string) => {
    const [, , id, key] = href.split('/')
    const response = await GET(new Request('https://adnexus.test'), {
      params: Promise.resolve({ id, key, file: n }),
    })
    return response.status === 200 ? response.text() : response.status
  }

  it('правка факта снимок не меняет, а его скриншот не удаляет', async () => {
    const own = await brand()
    const [inReport, free] = [
      await single(own, (await format()).id),
      await single(own, (await format()).id),
    ]
    const path = await shot(inReport.id)
    succeeded(await create(form({ contractId: own.contract.id })))
    const [report] = await list(own)
    const was = await openHref(report.href)
    const other = await shot(free.id)

    succeeded(await as(manager, () => deleteFact(inReport.id)))
    assert.deepEqual(deleted, [])
    // Файл, которого в отчётах нет, удаляется как раньше.
    succeeded(await as(manager, () => deleteFact(free.id)))
    assert.deepEqual(deleted, [other])
    assert.deepEqual(await openHref(report.href), was)

    const n = was!.data.publications.findIndex((p) => p.screenshot)
    assert.equal(await read(report.href, String(n)), path)
  })

  it('замена скриншота: из отчёта остаётся, прочий удаляется', async () => {
    const own = await brand()
    const booking = await single(own, (await format()).id)
    const first = await shot(booking.id)
    const replace = async () => {
      const screenshot = {
        ...file(),
        pathname: `facts/${crypto.randomUUID()}.png`,
      }
      const fd = formData({
        bookingId: booking.id,
        outcome: 'published',
        date: '2026-03-10',
        time: '12:00',
        screenshot: JSON.stringify(screenshot),
      })
      succeeded(await as(manager, () => saveFact({}, fd)))
      return screenshot.pathname
    }
    succeeded(await create(form({ contractId: own.contract.id })))
    const second = await replace()
    assert.deepEqual(deleted, [], first)
    await replace()
    assert.deepEqual(deleted, [second])
  })

  it('факт удалили, пока отчёт записывали, — отчёта с битым файлом нет', async () => {
    const own = await brand()
    const booking = await single(own, (await format()).id)
    const path = await shot(booking.id)
    const fd = form({ contractId: own.contract.id })
    const result = await during(
      (tx) =>
        tx.query('select 1 from contracts where id = $1 for update', [
          own.contract.id,
        ]),
      () => create(fd),
      1,
      async () => succeeded(await as(manager, () => deleteFact(booking.id))),
    )
    assert.match(result.error ?? '', /ещё раз/)
    assert.deepEqual(deleted, [path])
    assert.deepEqual(await list(own), [])
    // Та же форма отправляется снова.
    succeeded(await create(fd))
  })

  it('проверка файла упала — факт удалён, файл остался', async () => {
    const own = await brand()
    const booking = await single(own, (await format()).id)
    await shot(booking.id)
    const rename = (from: string, to: string) =>
      getDb().execute(sql.raw(`alter table ${from} rename to ${to}`))
    await rename('client_reports', 'away')
    try {
      succeeded(await as(manager, () => deleteFact(booking.id)))
    } finally {
      await rename('away', 'client_reports')
    }
    assert.deepEqual(deleted, [])
  })

  it('чужой номер, путь вместо номера и закрытая ссылка — 404', async () => {
    const { report, booking } = await reported()
    const path = await shot(booking.id)
    // Скриншот внесли после отчёта: в снимке его нет.
    for (const n of ['0', '1', '-1', '999', path, '__proto__', '']) {
      assert.equal(await read(report.href, n), 404, n)
    }
    const own = await brand()
    const second = await single(own, (await format()).id)
    await shot(second.id)
    succeeded(await create(form({ contractId: own.contract.id })))
    const [open] = await list(own)
    assert.equal(typeof (await read(open.href, '0')), 'string')
    succeeded(await as(manager, () => revokeReport(open.id)))
    assert.equal(await read(open.href, '0'), 404)
  })
})

describe('listReports', () => {
  const find = (q: string, page = 1, who = manager) =>
    as(who, () => listReports({ q, page }))

  it('ищет по клиенту, договору и номеру заказа', async () => {
    const { own, report } = await reported()
    const { rows, total } = await find(own.name)
    assert.deepEqual([rows.map((r) => r.id), total], [[report.id], 1])
    assert.equal(rows[0].clientName, own.name)
    assert.equal(rows[0].contractId, own.contract.id)
    assert.equal(rows[0].orderId, null)
    assert.ok(
      (await find(own.contract.number)).rows.some((r) => r.id === report.id),
    )
    // Как написано в строке: «Договор № …».
    assert.ok(
      (await find(`№ ${own.contract.number}`)).rows.some(
        (r) => r.id === report.id,
      ),
    )
    // «%» — обычный знак, а не «что угодно».
    assert.equal((await find('%')).total, 0)

    const plan = await placed(own, manager, [slot(await format(), day(0))])
    succeeded(await create(form({ orderId: plan.id })))
    const [byOrder] = (await find(own.name)).rows
    assert.equal(byOrder.orderId, plan.id)
    const number = byOrder.subject.replace('Заказ ', '')
    assert.ok((await find(number)).rows.some((r) => r.id === byOrder.id))
  })

  it('менеджеру — только его клиенты, наблюдателю — все', async () => {
    const { own, report } = await reported()
    const other = await person('manager')
    assert.deepEqual(await find(own.name, 1, other), {
      rows: [],
      total: 0,
      page: 1,
    })
    assert.equal((await find(own.name, 1, viewer)).rows[0].id, report.id)
  })

  it('без права на отчёты список не открыть', async () => {
    await forbidden(await person('editor'), () => listReports({ page: 1 }))
    await forbidden(client.user, () => listReports({ page: 1 }))
  })

  it('страницы: ровно одна, одна и ещё отчёт, номер за краем', async () => {
    const { own, report } = await reported()
    const [row] = await getDb()
      .select()
      .from(clientReports)
      .where(eq(clientReports.id, report.id))
    const more = (from: number, to: number) =>
      Array.from({ length: to - from }, (_, i) => ({
        ...row,
        id: crypto.randomUUID(),
        requestKey: crypto.randomUUID(),
        version: from + i + 1,
      }))
    await getDb().insert(clientReports).values(more(1, REPORTS_PAGE_SIZE))
    const full = await find(own.name, 2)
    assert.deepEqual(
      [full.rows.length, full.total, full.page],
      [REPORTS_PAGE_SIZE, REPORTS_PAGE_SIZE, 1],
    )
    await getDb()
      .insert(clientReports)
      .values(more(REPORTS_PAGE_SIZE, REPORTS_PAGE_SIZE + 1))
    const [first, second] = [await find(own.name, 1), await find(own.name, 9)]
    assert.deepEqual([second.rows.length, second.page], [1, 2])
    const seen = new Set([...first.rows, ...second.rows].map((r) => r.id))
    assert.equal(seen.size, REPORTS_PAGE_SIZE + 1)
  })

  it('создание и отзыв обновляют раздел', async () => {
    revalidated.clear()
    const { own, report } = await reported()
    assert.ok(revalidated.has('/reports'))
    revalidated.clear()
    succeeded(await as(manager, () => revokeReport(report.id)))
    assert.ok(revalidated.has('/reports'))
    assert.equal((await find(own.name)).rows[0].state, 'revoked')
  })
})
