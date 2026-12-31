import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { saveChannelRule, blockChannel } from '@/app/actions/channels'
import { createOrder } from '@/app/actions/orders'
import { POST } from '@/app/api/orders/availability/route'
import { getDb } from '@/db'
import { bannerCapacity, bannerPoolFormats, bannerPools } from '@/db/schema'
import { availability, type Availability } from '@/lib/data/availability'
import {
  as,
  brand,
  changesNothing,
  day,
  format,
  formData,
  orderForm,
  pack,
  person,
  placed,
  service,
  setupStand,
  slot,
  succeeded,
  type Position,
} from './db/stand'

/*
  Проверка мест до отправки. Главное: форма видит ровно то, чем потом откажет
  `createOrder`, и сама проверка ничего не занимает.
*/

let manager: Awaited<ReturnType<typeof person>>
let client: Awaited<ReturnType<typeof brand>>
setupStand(async () => {
  manager = await person('manager')
  client = await brand()
})

let counter = 0
async function channel(rules: Record<string, string> = {}) {
  const name = `Площадка ${++counter}`
  const [post, story] = [
    await format({ channel: name }),
    await format({ channel: name }),
  ]
  if (Object.keys(rules).length) {
    succeeded(
      await as(manager, () =>
        saveChannelRule({}, formData({ channel: name, ...rules })),
      ),
    )
  }
  return { name, post, story }
}

const raw = (positions: Position[]) =>
  String(orderForm(client, manager, positions).get('positions'))
const check = (body: string) =>
  changesNothing(() => as(manager, () => availability(body)))
const free: Availability = { blocked: {}, over: {} }

/** Отвечают ли проверка и запись одинаково; возвращает ответ проверки. */
async function agrees(positions: Position[]) {
  const fd = orderForm(client, manager, positions)
  const answer = await check(String(fd.get('positions')))
  const { overReason = '', ...errors } =
    (await changesNothing(() => as(manager, () => createOrder({}, fd))))
      .errors ?? {}
  assert.deepEqual(answer.blocked, errors)
  for (const text of Object.values(answer.over)) {
    assert.ok(overReason.includes(text), `${overReason} — без «${text}»`)
  }
  assert.equal(!!overReason, Object.keys(answer.over).length > 0)
  return answer
}

describe('ответ тот же, что у записи заказа', () => {
  it('занят слот, занят канал, повтор внутри формы', async () => {
    const { name, post, story } = await channel()
    await placed(client, manager, [slot(post, day(0))])
    const same = await agrees([slot(post, day(0)), slot(post, day(1))])
    assert.deepEqual(Object.keys(same.blocked), ['slots.0.time'])
    assert.match(same.blocked['slots.0.time'], /Слот занят/)
    const other = await agrees([slot(story, day(0))])
    assert.match(
      other.blocked['slots.0.time'],
      new RegExp(`Канал занят.*${name}`),
    )
    const twice = await agrees([slot(post, day(2)), slot(story, day(2))])
    assert.match(twice.blocked['slots.1.time'], /Повтор/)
  })

  it('канал закрыт на эти дни', async () => {
    const { name, post } = await channel()
    succeeded(
      await as(manager, () =>
        blockChannel(
          {},
          formData({
            channel: name,
            startDate: day(3),
            endDate: day(4),
            reason: 'Профилактика',
          }),
        ),
      ),
    )
    const answer = await agrees([slot(post, day(3)), slot(post, day(5))])
    assert.deepEqual(Object.keys(answer.blocked), ['slots.0.date'])
    assert.match(answer.blocked['slots.0.date'], /закрыт.*Профилактика/)
  })

  it('лимит в день и интервал: записать можно, но с причиной', async () => {
    const { post } = await channel({ dailyLimit: '1', minInterval: '60' })
    await placed(client, manager, [slot(post, day(0), { time: '12:00' })])
    const answer = await agrees([slot(post, day(0), { time: '12:30' })])
    assert.deepEqual(answer.blocked, {})
    assert.match(answer.over['0'], /2-я публикация за день.*30 мин до/)
  })

  it('баннеру не хватает показов', async () => {
    const f = await format({ kind: 'service', banner: 'cpm', unit: '1000 cpm' })
    const pool = await place(f.id, 100_000)
    const banner = (quantity: number, due = '2027-01-31'): Position => ({
      id: f.id,
      quantity,
      services: [
        {
          formatId: f.id,
          banner: 'cpm',
          poolId: pool,
          start: '2027-01-01',
          due,
        },
      ],
      amount: 1000,
    })
    const answer = await agrees([banner(101)])
    assert.deepEqual(Object.keys(answer.blocked), ['services.0.pool'])
    assert.deepEqual(await check(raw([banner(100)])), free)
    // 367 дней и годы вперёд до базы не доходят.
    for (const due of ['2028-01-02', '9999-12-31']) {
      const long = await agrees([banner(1, due)])
      assert.deepEqual(Object.keys(long.blocked), ['services.0.due'])
    }
  })

  it('состав пакета сменился под открытой формой', async () => {
    const [a, b] = [await format(), await format()]
    const bundle = await pack([a, b])
    const answer = await agrees([
      {
        id: bundle.id,
        kind: 'package',
        slots: [{ formatId: a.id, date: day(0) }],
        amount: 1000,
      },
    ])
    assert.match(answer.blocked['positions.0.target'], /Состав изменили/)
  })
})

async function place(formatId: string, impressions: number) {
  const db = getDb()
  const [row] = await db
    .insert(bannerPools)
    .values({
      place: `Место ${++counter}`,
      device: 'mobile',
      updatedBy: 'тест',
    })
    .returning()
  await db.insert(bannerPoolFormats).values({ poolId: row.id, formatId })
  await db.insert(bannerCapacity).values({
    poolId: row.id,
    startDate: '2027-01-01',
    endDate: '2027-01-31',
    impressions,
    measuredOn: '2026-12-28',
    source: 'тест',
    createdBy: 'тест',
  })
  return row.id
}

describe('форма заполнена не до конца', () => {
  it('пустые даты не мешают проверить остальные', async () => {
    const [post, other] = [await format(), await format()]
    await placed(client, manager, [slot(post, day(0))])
    const answer = await check(
      raw([slot(post, ''), slot(post, day(0)), slot(other, '')]),
    )
    assert.deepEqual(Object.keys(answer.blocked), ['slots.1.time'])
  })

  it('баннер без места и позиция без продукта — ещё не ошибка', async () => {
    const f = await format({ kind: 'service', banner: 'cpm', unit: '1000 cpm' })
    await place(f.id, 100_000)
    const [post] = [await format()]
    const answer = await check(
      raw([
        {
          id: f.id,
          services: [
            { formatId: f.id, banner: 'cpm', poolId: '', start: '', due: '' },
          ],
          amount: 1000,
        },
        { id: '', amount: 0 },
        slot(post, day(0)),
        service(await format({ kind: 'service' }), ''),
      ]),
    )
    assert.deepEqual(answer, free)
  })

  it('выходов больше ста во всём заказе', async () => {
    const [a, b] = [await format(), await format()]
    const many = (f: { id: string }, n: number, from: number): Position => ({
      id: f.id,
      quantity: n,
      slots: Array.from({ length: n }, (_, i) => ({
        formatId: f.id,
        date: day(from + i),
      })),
      amount: 1000,
    })
    assert.deepEqual(await check(raw([many(a, 60, 0), many(b, 40, 0)])), free)
    const answer = await agrees([many(a, 60, 0), many(b, 41, 0)])
    assert.match(answer.blocked.positions, /101/)
  })
})

describe('маршрут', () => {
  const ask = (body: string) =>
    POST(
      new Request('http://x/api/orders/availability', { method: 'POST', body }),
    )

  it('сотруднику с заказами отвечает и не даёт хранить ответ', async () => {
    const response = await as(manager, async () =>
      ask(raw([slot(await format(), day(0))])),
    )
    assert.equal(response.status, 200)
    assert.match(response.headers.get('Cache-Control') ?? '', /no-store/)
    assert.deepEqual(await response.json(), free)
  })

  it('без входа — 401, без права на заказы — 403', async () => {
    assert.equal((await ask('[]')).status, 401)
    const viewer = await person('viewer')
    const advertiser = await person('advertiser', client.id)
    for (const who of [viewer, advertiser]) {
      assert.equal((await as(who, () => ask('[]'))).status, 403)
    }
  })

  it('негодное тело — 400', async () => {
    for (const body of ['', '{', '{}', 'null', `["${'x'.repeat(200_000)}"]`]) {
      assert.equal((await as(manager, () => ask(body))).status, 400)
    }
  })
})
