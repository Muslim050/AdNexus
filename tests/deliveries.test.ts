import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { desc, eq } from 'drizzle-orm'
import { getDb } from '@/db'
import { bookingFacts, bookingMaterials, factStats } from '@/db/schema'
import { deleteBooking, updateBooking } from '@/app/actions/bookings'
import { reviewStat, saveFact, saveImpressions } from '@/app/actions/facts'
import {
  reviewMaterial,
  saveMaterialText,
  uploadMaterial,
} from '@/app/actions/materials'
import { ObligationCard } from '@/components/facts/ObligationCard'
import { SessionProvider } from '@/components/session/SessionProvider'
import { ToastProvider } from '@/components/ui/Toast'
import { bookingsBetween } from '@/lib/data/bookings'
import {
  DELIVERY_PAGE_SIZE,
  delivery,
  deliveryOptions,
} from '@/lib/data/deliveries'
import { formatDay } from '@/lib/dates'
import { brandKey } from '@/lib/deliveries'
import { MAX_MATERIAL_TEXT } from '@/lib/materials'
import { NOT_YOUR_CLIENT } from '@/lib/visibility'
import { addDays, todayTashkent } from '@/lib/week'
import {
  as,
  assign,
  bookingForm,
  bookingRow,
  brand,
  changesNothing,
  day,
  during,
  file,
  forbidden,
  format,
  formData,
  payItem,
  person,
  placed,
  publishIn,
  service,
  setupStand,
  single,
  slot,
  succeeded,
} from './db/stand'

/* «Размещения»: материал текстом, условия, показы и что можно выбрать. */

// tsx собирает .jsx (наш Toast) по-старому: ему нужен React в глобальной области.
Object.assign(globalThis, { React })

type Person = Awaited<ReturnType<typeof person>>
let admin: Person, editor: Person, data: Person, finance: Person
let lead: Person, other: Person
setupStand(async () => {
  admin = await person('admin')
  editor = await person('editor')
  data = await person('data')
  finance = await person('finance')
  lead = await person('manager')
  other = await person('manager')
})

const past = addDays(todayTashkent(), -5)
const past1 = addDays(todayTashkent(), -4)

/** Бронь клиента, за которого отвечает `lead`. */
async function post(date = day(0)) {
  const own = await brand()
  await assign(own, lead)
  const row = await single(own, (await format()).id, {
    date,
    status: 'active',
    managerId: lead.id,
  })
  return { own, row }
}
const write = (who: Person, bookingId: string, text: string) =>
  as(who, () => saveMaterialText({}, formData({ bookingId, text })))
const versions = (bookingId: string) =>
  getDb()
    .select()
    .from(bookingMaterials)
    .where(eq(bookingMaterials.bookingId, bookingId))
    .orderBy(desc(bookingMaterials.version))
const decide = (id: string, decision: string, seen = 'pending') =>
  as(editor, () =>
    reviewMaterial(
      {},
      formData({ materialId: id, seen, decision, comment: 'поправить' }),
    ),
  )
const release = (who: Person, bookingId: string, over = {}) =>
  as(who, () =>
    saveFact(
      {},
      formData({
        bookingId,
        outcome: 'published',
        date: past,
        time: '12:00',
        ...over,
      }),
    ),
  )
const count = (who: Person, bookingId: string, over = {}) =>
  as(who, () =>
    saveImpressions(
      {},
      formData({
        bookingId,
        impressions: '5000',
        measuredOn: past1,
        source: 'статистика канала',
        ...over,
      }),
    ),
  )
const factOf = async (bookingId: string) =>
  (
    await getDb()
      .select()
      .from(bookingFacts)
      .where(eq(bookingFacts.bookingId, bookingId))
  )[0]

describe('материал текстом', () => {
  it('ждёт согласования, правка сбрасывает его, повтор — нет', async () => {
    const { row } = await post()
    succeeded(await write(editor, row.id, 'Пост\r\nhttps://t.me/daryo/1'))
    const [first] = await versions(row.id)
    assert.deepEqual(
      [first.version, first.text, first.file, first.status],
      [1, 'Пост\nhttps://t.me/daryo/1', null, 'pending'],
    )
    succeeded(await decide(first.id, 'approved'))
    succeeded(await write(editor, row.id, 'Пост\nhttps://t.me/daryo/1'))
    assert.equal((await versions(row.id)).length, 1)
    assert.equal((await versions(row.id))[0].status, 'approved')

    succeeded(await write(lead, row.id, 'Другой пост'))
    const [second] = await versions(row.id)
    assert.deepEqual([second.version, second.status], [2, 'pending'])
  })

  it('возвращённый текст можно прислать ещё раз', async () => {
    const { row } = await post()
    succeeded(await write(editor, row.id, 'Пост'))
    succeeded(await decide((await versions(row.id))[0].id, 'returned'))
    succeeded(await write(editor, row.id, 'Пост'))
    assert.equal((await versions(row.id))[0].version, 2)
  })

  it('идёт вперемешку с файлами', async () => {
    const { row } = await post()
    const upload = () =>
      as(editor, () =>
        uploadMaterial(
          {},
          formData({ bookingId: row.id, file: JSON.stringify(file()) }),
        ),
      )
    succeeded(await write(editor, row.id, 'Пост'))
    succeeded(await upload())
    succeeded(await write(editor, row.id, 'Пост'))
    assert.deepEqual(
      (await versions(row.id)).map((v) => [v.version, v.text, !!v.file]),
      [
        [3, 'Пост', false],
        [2, '', true],
        [1, 'Пост', false],
      ],
    )
  })

  it('граница длины и пустой текст', async () => {
    const { row } = await post()
    for (const bad of ['', '  \n ', 'я'.repeat(MAX_MATERIAL_TEXT + 1)]) {
      const state = await changesNothing(() => write(editor, row.id, bad))
      assert.ok(state.errors?.text)
    }
    succeeded(await write(editor, row.id, 'я'.repeat(MAX_MATERIAL_TEXT)))
  })

  it('чужому менеджеру и наблюдателю нельзя, вышедшую не меняют', async () => {
    const { row } = await post(past)
    const denied = await changesNothing(() => write(other, row.id, 'Пост'))
    assert.equal(denied.error, NOT_YOUR_CLIENT)
    await forbidden(finance, () =>
      saveMaterialText({}, formData({ bookingId: row.id, text: 'Пост' })),
    )
    succeeded(await release(editor, row.id))
    const late = await changesNothing(() => write(editor, row.id, 'Пост'))
    assert.match(late.error ?? '', /уже вышла/)
  })

  it('публикацию отметили, пока сохраняли, — версии нет', async () => {
    const { row } = await post(past)
    const state = await during(
      (tx) => publishIn(tx, row.id),
      () => write(editor, row.id, 'Пост'),
    )
    assert.match(state.error ?? '', /успели изменить/)
    assert.equal((await versions(row.id)).length, 0)
  })

  it('бронь с текстом не передать другому бренду, снять можно', async () => {
    const { row } = await post()
    const next = await brand()
    succeeded(await write(editor, row.id, 'Секрет бренда'))
    const state = await changesNothing(() =>
      as(admin, () =>
        updateBooking(
          {},
          bookingForm(row, {
            advertiserId: next.id,
            contractId: next.contract.id,
          }),
        ),
      ),
    )
    assert.match(state.errors?.advertiserId ?? '', /материалы прежнего/)
    succeeded(await as(admin, () => deleteBooking(row.id, [])))
  })

  it('текст написали, пока бронь передавали, — бренд прежний', async () => {
    const { own, row } = await post()
    const next = await brand()
    await during(
      async (tx) => {
        await tx.query('select id from bookings where id = $1 for update', [
          row.id,
        ])
        await tx.query(
          `insert into booking_materials (booking_id, version, text, created_by)
           values ($1, 1, 'Секрет', 'тест')`,
          [row.id],
        )
      },
      () =>
        as(admin, () =>
          updateBooking(
            {},
            bookingForm(row, {
              advertiserId: next.id,
              contractId: next.contract.id,
            }),
          ),
        ),
    )
    assert.equal((await bookingRow(row.id)).advertiserId, own.id)
  })
})

describe('условия размещения', () => {
  it('с отметкой — «Выполнен», без неё факт сохранён с расхождением', async () => {
    for (const [mark, status] of [
      ['on', 'completed'],
      ['', 'active'],
    ]) {
      const own = await brand()
      // Без показов по плану: иначе итог ждал бы их.
      const f = await format({ impressions: 0 })
      const row = await single(own, f.id, {
        date: past,
        contractId: null,
        status: 'active',
      })
      succeeded(await write(editor, row.id, 'Пост'))
      succeeded(await decide((await versions(row.id))[0].id, 'approved'))
      const state = await release(editor, row.id, { conditionsMet: mark })
      succeeded(state)
      assert.equal((await factOf(row.id)).conditionsMet, mark === 'on')
      assert.equal((await bookingRow(row.id)).status, status)
      assert.equal(/Условия размещения/.test(state.message ?? ''), !mark)
    }
  })
})

describe('показы отдельной формой', () => {
  it('пишут версию на проверку и не трогают остальной факт', async () => {
    const { row } = await post(past)
    succeeded(await release(editor, row.id, { link: 'https://t.me/daryo/7' }))
    const before = await factOf(row.id)
    succeeded(await count(data, row.id))
    const after = await factOf(row.id)
    assert.deepEqual(
      { ...after, updatedAt: null },
      { ...before, impressions: 5000, updatedAt: null },
    )
    // Повтор той же отправки второй версии не создаёт.
    succeeded(await count(data, row.id))
    const stats = await getDb()
      .select()
      .from(factStats)
      .where(eq(factStats.bookingId, row.id))
    assert.deepEqual(
      stats.map((s) => [s.value, s.status, s.createdById]),
      [[5000, 'pending', data.id]],
    )
  })

  it('без факта, у невышедшей и с неверным замером — отказ', async () => {
    const { row } = await post(past)
    const none = await changesNothing(() => count(editor, row.id))
    assert.match(none.error ?? '', /Сначала внесите факт/)
    succeeded(await release(editor, row.id))
    for (const [over, field] of [
      [{ impressions: '' }, 'impressions'],
      [{ impressions: '1,5' }, 'impressions'],
      [{ measuredOn: '' }, 'measuredOn'],
      [{ measuredOn: addDays(past, -1) }, 'measuredOn'],
      [{ measuredOn: addDays(todayTashkent(), 1) }, 'measuredOn'],
      [{ source: '' }, 'source'],
    ] as const) {
      const state = await changesNothing(() => count(editor, row.id, over))
      assert.ok(state.errors?.[field], field)
    }
    const foreign = await changesNothing(() => count(other, row.id))
    assert.equal(foreign.error, NOT_YOUR_CLIENT)
  })

  it('правка факта без полей показов оставляет те, что внесли рядом', async () => {
    const { row } = await post(past)
    const keep = (over = {}) =>
      release(editor, row.id, { keepStats: '1', impressions: '7', ...over })
    const stats = async () =>
      (
        await getDb()
          .select()
          .from(factStats)
          .where(eq(factStats.bookingId, row.id))
          .orderBy(factStats.version)
      ).map((s) => [s.value, s.measuredOn, s.source, s.status])
    // Первый факт: показов ещё нет.
    succeeded(await keep())
    assert.equal((await factOf(row.id)).impressions, null)
    assert.deepEqual(await stats(), [])

    succeeded(await count(data, row.id))
    const first = [5000, past1, 'статистика канала', 'pending']
    succeeded(await keep({ comment: 'поправили' }))
    const fact = await factOf(row.id)
    assert.deepEqual([fact.impressions, fact.comment], [5000, 'поправили'])
    assert.deepEqual(await stats(), [first])

    // Число видно на скриншоте: с новым его проверяют заново.
    const screenshot = JSON.stringify({
      ...file(),
      pathname: 'facts/proof.png',
    })
    succeeded(await keep({ screenshot }))
    succeeded(await keep({ screenshot }))
    assert.deepEqual(await stats(), [first, first])

    const late = await changesNothing(() =>
      keep({ screenshot, date: addDays(past1, 1) }),
    )
    assert.match(late.errors?.date ?? '', /Показы сняты раньше/)

    succeeded(await keep({ outcome: 'missed', comment: 'сбой' }))
    assert.equal((await factOf(row.id)).impressions, null)
    // Снова вышла: прежнее число само не возвращается.
    succeeded(await keep())
    assert.equal((await factOf(row.id)).impressions, null)
  })

  it('скриншот сменил коллега — своё число всё равно не подтвердить', async () => {
    const { own, row } = await post(past)
    succeeded(await release(editor, row.id))
    succeeded(await count(data, row.id))
    const screenshot = JSON.stringify({
      ...file(),
      pathname: 'facts/proof.png',
    })
    succeeded(await release(editor, row.id, { keepStats: '1', screenshot }))
    const [last] = await getDb()
      .select()
      .from(factStats)
      .where(eq(factStats.bookingId, row.id))
      .orderBy(desc(factStats.version))
    assert.deepEqual([last.version, last.createdById], [2, editor.id])
    const approve = (who: Person) =>
      as(who, () =>
        reviewStat(
          {},
          formData({ statId: last.id, seen: 'pending', decision: 'approved' }),
        ),
      )
    const mine = async (who: Person) => {
      const found = await as(who, () => delivery(brandKey(own.id), 1))
      const [o] = found?.obligations ?? []
      return o?.kind === 'slot' && o.slot.stats[0].mine
    }
    assert.deepEqual([await mine(data), await mine(admin)], [true, false])
    const state = await changesNothing(() => approve(data))
    assert.match(state.error ?? '', /внесли вы/)
    succeeded(await approve(admin))
  })

  it('факт удалили, пока сохраняли, — ни числа, ни версии', async () => {
    const { row } = await post(past)
    succeeded(await release(editor, row.id))
    const state = await during(
      async (tx) => {
        await tx.query('select id from bookings where id = $1 for update', [
          row.id,
        ])
        await tx.query('delete from booking_facts where booking_id = $1', [
          row.id,
        ])
      },
      () => count(editor, row.id),
    )
    assert.match(state.error ?? '', /Сначала внесите факт/)
    const stats = await getDb()
      .select()
      .from(factStats)
      .where(eq(factStats.bookingId, row.id))
    assert.deepEqual(stats, [])
  })
})

describe('что можно выбрать', () => {
  const options = (who: Person) => as(who, deliveryOptions)
  const open = (who: Person, key: string, page = 1) =>
    as(who, () => delivery(key, page))

  /** Заказ бренда на две публикации и услугу и одна бронь без заказа. */
  async function mixed() {
    const own = await brand()
    await assign(own, lead)
    const f = await format()
    const plan = await placed(own, admin, [
      slot(f, day(3)),
      slot(f, day(1)),
      service(await format({ kind: 'service' }), day(2)),
    ])
    const alone = await single(own, f.id, { date: past })
    return { own, plan, alone }
  }

  it('заказ целиком и по порядку, бронь без заказа — отдельно', async () => {
    const { own, plan, alone } = await mixed()
    const list = await options(admin)
    const order = list.find((o) => o.key === plan.order.id)
    const rest = list.find((o) => o.key === brandKey(own.id))
    assert.deepEqual([order?.total, order?.done, order?.waiting], [3, 0, 0])
    assert.deepEqual([rest?.total, rest?.done, rest?.waiting], [1, 0, 1])

    const found = await open(admin, plan.order.id)
    assert.deepEqual(
      found?.obligations.map((o) => [
        o.n,
        o.kind === 'slot' ? o.slot.date : o.service.dueDate,
      ]),
      [
        [1, day(1)],
        [2, day(2)],
        [3, day(3)],
      ],
    )
    const single = await open(admin, brandKey(own.id))
    assert.deepEqual(
      single?.obligations.map((o) => o.kind === 'slot' && o.slot.id),
      [alone.id],
    )
    assert.equal(single?.money, null)
  })

  it('бронь без рекламодателя не теряется', async () => {
    const f = await format()
    const row = await single(await brand(), f.id, {
      date: past1,
      advertiserId: null,
      contractId: null,
    })
    assert.ok((await options(editor)).some((o) => o.key === brandKey(null)))
    const found = await open(editor, brandKey(null))
    assert.ok(
      found?.obligations.some((o) => o.kind === 'slot' && o.slot.id === row.id),
    )
  })

  it('номер, состав и суммы — только тем, кому виден заказ', async () => {
    const { plan } = await mixed()
    const number = `№ ${plan.order.number}`
    await payItem(plan, plan.items[2].id)
    for (const who of [admin, finance, lead]) {
      const found = await open(who, plan.order.id)
      assert.ok(found?.label.startsWith(number))
      assert.equal(found?.orderId, plan.order.id)
      assert.equal(
        found?.money?.total,
        plan.items.reduce((sum, i) => sum + Number(i.amount), 0),
      )
      assert.equal(found?.money?.paid, 100)
    }
    for (const who of [editor, data, other]) {
      const found = await open(who, plan.order.id)
      assert.equal(found?.obligations.length, 3)
      assert.equal(found?.orderId, null)
      assert.equal(found?.money, null)
      // Заказы одной кампании без номера различает дата.
      assert.ok(found?.label.endsWith(`с ${formatDay(day(1))}`))
      const text = JSON.stringify([
        found,
        (await options(who)).filter((o) => o.key === plan.order.id),
      ])
      assert.ok(!text.includes(number))
      assert.ok(!text.includes(String(Number(plan.items[2].amount))))
      assert.ok(!text.includes('"clientManagerId"'))
    }
  })

  it('неизвестный заказ — null, страницы не теряют и не повторяют', async () => {
    assert.equal(await open(admin, crypto.randomUUID()), null)
    assert.equal(await open(admin, 'что угодно'), null)
    const own = await brand()
    const f = await format()
    const made: string[] = []
    for (let i = 0; i <= DELIVERY_PAGE_SIZE; i++) {
      made.push((await single(own, f.id, { date: day(i) })).id)
    }
    const key = brandKey(own.id)
    const pages = [await open(admin, key), await open(admin, key, 2)]
    assert.deepEqual(
      pages.map((p) => p?.obligations.length),
      [DELIVERY_PAGE_SIZE, 1],
    )
    const seen = pages.flatMap((p) =>
      (p?.obligations ?? []).map((o) => (o.kind === 'slot' ? o.slot.id : '')),
    )
    assert.deepEqual(seen.sort(), made.sort())
    // Страницы уже нет — открывается последняя.
    assert.equal((await open(admin, key, 9))?.page, 2)
  })
})

it('календарь отдаёт текст материала вместе с бронью', async () => {
  const { row } = await post()
  succeeded(await write(editor, row.id, 'Пост'))
  const seen = await as(admin, () => bookingsBetween(row.date, row.date))
  const [material] = seen.find((b) => b.id === row.id)?.materials ?? []
  assert.deepEqual([material.text, material.file], ['Пост', null])
})

describe('карточка обязательства', () => {
  const now = { date: todayTashkent(), time: '23:59' }
  const card = async (who: Person, key: string, id: string) => {
    const found = await as(who, () => delivery(key, 1))
    const o = found?.obligations.find(
      (x) => x.kind === 'slot' && x.slot.id === id,
    )
    assert.ok(found && o)
    return renderToStaticMarkup(
      React.createElement(
        SessionProvider,
        { user: { ...who, isAgency: false } as never } as never,
        React.createElement(
          ToastProvider,
          null,
          React.createElement(ObligationCard, {
            obligation: o,
            total: found.total,
            orderVisible: found.orderId !== null,
            role: who.role,
            now,
          }),
        ),
      ),
    )
  }

  it('редактор вносит материал, факт и показы, финансы только смотрят', async () => {
    const { own, row } = await post(past)
    const key = brandKey(own.id)
    const fresh = await card(editor, key, row.id)
    for (const text of [
      'Обязательство 1 / 1',
      'Сохранить материал',
      'name="conditionsMet"',
      'Показы вносят после факта выхода',
    ]) {
      assert.ok(fresh.includes(text), text)
    }
    // Показы — своим блоком: в новой форме факта их нет.
    assert.ok(!fresh.includes('name="impressions"'))
    assert.ok(!(await card(finance, key, row.id)).includes('<form'))

    succeeded(await release(editor, row.id))
    const out = await card(editor, key, row.id)
    assert.equal(out.split('name="impressions"').length - 1, 1)
    assert.ok(out.includes('Публикация вышла — материал больше не меняется'))
    assert.ok(!(await card(finance, key, row.id)).includes('<form'))
  })

  it('до планового времени факт не вносят', async () => {
    const { own, row } = await post(day(0))
    const html = await card(editor, brandKey(own.id), row.id)
    assert.ok(html.includes('Факт вносят после планового времени'))
    assert.ok(!html.includes('name="conditionsMet"'))
  })
})
