import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { eq } from 'drizzle-orm'
import { getDb } from '@/db'
import { bookingEvents, bookings, channelBlocks } from '@/db/schema'
import { createBooking, updateBooking } from '@/app/actions/bookings'
import {
  blockChannel,
  saveChannelRule,
  unblockChannel,
} from '@/app/actions/channels'
import { addOrderItem, createOrder } from '@/app/actions/orders'
import { bookingsBetween } from '@/lib/data/bookings'
import { blocksBetween, listChannels } from '@/lib/data/channels'
import {
  as,
  bookingForm,
  bookingRow,
  brand,
  changesNothing,
  day,
  during,
  forbidden,
  format,
  formData,
  itemForm,
  orderForm,
  person,
  placed,
  setupStand,
  single,
  slot,
  succeeded,
} from './db/stand'

let manager: Awaited<ReturnType<typeof person>>
let client: Awaited<ReturnType<typeof brand>>
setupStand(async () => {
  manager = await person('manager')
  client = await brand()
})

let counter = 0
/** Канал с двумя форматами и правилами. */
async function channel(rules: Record<string, string> = {}) {
  const name = `Канал ${++counter}`
  const [post, story] = [
    await format({ channel: name }),
    await format({ channel: name }),
  ]
  if (Object.keys(rules).length) succeeded(await setRules(name, rules))
  return { name, post, story }
}

const setRules = (name: string, rules: Record<string, string>) =>
  as(manager, () => saveChannelRule({}, formData({ channel: name, ...rules })))
const block = (
  name: string,
  startDate: string,
  endDate = startDate,
  reason = 'Профилактика',
) =>
  as(manager, () =>
    blockChannel({}, formData({ channel: name, startDate, endDate, reason })),
  )

const form = (
  f: { id: string },
  time: string,
  more: Record<string, string> = {},
) =>
  formData({
    date: day(0),
    time,
    formatId: f.id,
    managerId: manager.id,
    advertiserId: client.id,
    contractId: client.contract.id,
    campaignName: 'Весна',
    amount: '500000',
    status: 'received',
    ...more,
  })
const book = (...args: Parameters<typeof form>) =>
  as(manager, () => createBooking({}, form(...args)))
const request = (...args: Parameters<typeof form>) =>
  as(client.user, () => createBooking({}, form(...args)))
const update = (fd: FormData) => as(manager, () => updateBooking({}, fd))
const order = (
  positions: Parameters<typeof orderForm>[2],
  more: Record<string, string> = {},
) =>
  as(manager, () =>
    createOrder({}, orderForm(client, manager, positions, more)),
  )

const onChannel = (name: string) =>
  getDb().select().from(bookings).where(eq(bookings.channel, name))
const eventsOf = async (name: string) =>
  getDb()
    .select({
      kind: bookingEvents.kind,
      reason: bookingEvents.reason,
      note: bookingEvents.note,
    })
    .from(bookingEvents)
    .innerJoin(bookings, eq(bookings.id, bookingEvents.bookingId))
    .where(eq(bookings.channel, name))
const OVER = { overReason: 'Договорились с редакцией' }

describe('лимит в день', () => {
  it('ровно лимит проходит, следующая — только с причиной', async () => {
    const { name, post, story } = await channel({ dailyLimit: '2' })
    succeeded(await book(post, '10:00'))
    succeeded(await book(story, '12:00'))
    const refused = await changesNothing(() => book(post, '14:00'))
    assert.match(
      refused.errors?.overReason ?? '',
      /3-я публикация за день при лимите 2/,
    )
    // Общая причина поздней брони лимит не открывает.
    const other = await changesNothing(() =>
      book(post, '14:00', { reason: 'Просьба клиента' }),
    )
    assert.ok(other.errors?.overReason)

    succeeded(await book(post, '14:00', OVER))
    assert.deepEqual(await eventsOf(name), [
      {
        kind: 'over',
        reason: OVER.overReason,
        note: `«${name}»: 3-я публикация за день при лимите 2`,
      },
    ])
    // На другой день счёт свой.
    succeeded(await book(post, '10:00', { date: day(1) }))
  })

  it('публикации одного заказа считаются вместе', async () => {
    const { name, post, story } = await channel({ dailyLimit: '1' })
    const positions = [
      slot(post, day(0), { time: '10:00' }),
      slot(story, day(0), { time: '15:00' }),
    ]
    const { errors } = await changesNothing(() => order(positions))
    assert.match(errors?.overReason ?? '', /2-я публикация за день/)
    succeeded(await order(positions, OVER))
    assert.equal((await onChannel(name)).length, 2)
    assert.deepEqual(
      (await eventsOf(name)).map((e) => e.kind),
      ['over', 'over'],
    )
  })

  it('действует и на позицию, добавленную к заказу', async () => {
    const { post } = await channel({ dailyLimit: '1' })
    const plan = await placed(client, manager, [slot(post, day(0))])
    const add = (more = {}) =>
      as(manager, () =>
        addOrderItem(
          {},
          itemForm(plan.id, slot(post, day(0), { time: '18:00' }), more),
        ),
      )
    const { errors } = await changesNothing(() => add())
    assert.ok(errors?.overReason)
    succeeded(await add(OVER))
  })

  it('рекламодателю — отказ без чисел, причина ему не помогает', async () => {
    const { name, post } = await channel({ dailyLimit: '1' })
    succeeded(await request(post, '10:00'))
    const { errors } = await changesNothing(() => request(post, '15:00', OVER))
    assert.match(errors?.date ?? '', /недоступен/)
    assert.doesNotMatch((errors?.date ?? '').replace(name, ''), /\d|лимит/)
    assert.equal(errors?.overReason, undefined)
  })
})

describe('интервал', () => {
  it('ровно интервал проходит, на минуту меньше — нет', async () => {
    const { post, story } = await channel({ minInterval: '60' })
    succeeded(await book(post, '12:00'))
    for (const time of ['11:01', '12:59']) {
      const { errors } = await changesNothing(() => book(story, time))
      assert.match(errors?.overReason ?? '', /59 мин до публикации .* в 12:00/)
    }
    succeeded(await book(story, '11:00'))
    succeeded(await book(story, '13:00'))
  })

  it('считается через полночь', async () => {
    const { post } = await channel({ minInterval: '60' })
    succeeded(await book(post, '23:50'))
    const { errors } = await changesNothing(() =>
      book(post, '00:10', { date: day(1) }),
    )
    assert.match(errors?.overReason ?? '', /20 мин/)
  })

  it('рекламодателю — отказ у времени без чисел', async () => {
    const { name, post } = await channel({ minInterval: '60' })
    succeeded(await book(post, '12:00'))
    const { errors } = await changesNothing(() => request(post, '12:30', OVER))
    assert.match(errors?.time ?? '', /рядом уже стоит публикация/)
    assert.doesNotMatch((errors?.time ?? '').replace(name, ''), /\d/)
  })

  it('занятая минута — «занято», а не просьба о причине', async () => {
    const { post, story } = await channel({
      dailyLimit: '1',
      minInterval: '60',
    })
    succeeded(await book(post, '12:00'))
    const { errors } = await changesNothing(() => book(story, '12:00'))
    assert.ok(errors?.time)
    assert.equal(errors?.overReason, undefined)
  })
})

describe('закрытые дни', () => {
  it('не обойти причиной: ни брони, ни заказу, ни рекламодателю', async () => {
    const { name, post } = await channel()
    succeeded(await block(name, day(0), day(2)))
    for (const date of [day(0), day(2)]) {
      const { errors } = await changesNothing(() =>
        book(post, '12:00', { ...OVER, date }),
      )
      assert.match(errors?.date ?? '', /закрыт .*Профилактика/)
    }
    const ordered = await changesNothing(() =>
      order([slot(post, day(1))], OVER),
    )
    assert.match(ordered.errors?.['slots.0.date'] ?? '', /закрыт/)
    const own = await changesNothing(() => request(post, '12:00'))
    assert.match(own.errors?.date ?? '', /недоступен/)
    assert.doesNotMatch(own.errors?.date ?? '', /Профилактика/)

    succeeded(await book(post, '12:00', { date: day(3) }))
  })

  it('принятая бронь остаётся и правится, но на закрытый день не переезжает', async () => {
    const { name, post } = await channel()
    const inside = await single(client, post.id, {
      channel: name,
      managerId: manager.id,
    })
    const outside = await single(client, post.id, {
      channel: name,
      managerId: manager.id,
      date: day(5),
    })
    const answer = succeeded(await block(name, day(0)))
    assert.match(answer.message ?? '', /Уже стоит публикаций: 1/)
    const [row] = (await as(manager, listChannels)).filter(
      (c) => c.channel === name,
    )
    assert.deepEqual(
      row.blocks[0].booked.map((b) => b.id),
      [inside.id],
    )
    succeeded(await update(bookingForm(inside, { comment: 'Правка' })))
    const { errors } = await changesNothing(() =>
      update(
        bookingForm(outside, {
          date: day(0),
          time: '18:00',
          reason: 'Просьба клиента',
          ...OVER,
        }),
      ),
    )
    assert.match(errors?.date ?? '', /закрыт/)
  })

  it('открыли — снова можно; повтор открытия не ошибка', async () => {
    const { name, post } = await channel()
    succeeded(await block(name, day(0)))
    const [row] = await getDb()
      .select()
      .from(channelBlocks)
      .where(eq(channelBlocks.channel, name))
    succeeded(await as(manager, () => unblockChannel(row.id)))
    succeeded(await as(manager, () => unblockChannel(row.id)))
    succeeded(await book(post, '12:00'))
  })

  it('клиент видит дни без причины', async () => {
    const { name } = await channel()
    succeeded(await block(name, day(0)))
    const seen = async (who: typeof manager) =>
      (await as(who, () => blocksBetween(day(0), day(0)))).find(
        (b) => b.channel === name,
      )?.reason
    assert.equal(await seen(manager), 'Профилактика')
    assert.equal(await seen(client.user), '')
  })
})

describe('правка брони', () => {
  it('без сдвига правила не проверяет, перенос на занятый день — да', async () => {
    const { name, post } = await channel()
    const first = await single(client, post.id, {
      channel: name,
      managerId: manager.id,
    })
    const near = await single(client, post.id, {
      channel: name,
      managerId: manager.id,
      time: '12:10',
    })
    const far = await single(client, post.id, {
      channel: name,
      managerId: manager.id,
      date: day(9),
    })
    succeeded(await setRules(name, { dailyLimit: '1', minInterval: '60' }))
    succeeded(await update(bookingForm(near, { comment: 'Правка' })))
    // Сдвиг внутри дня числа публикаций не меняет: лимит ни при чём.
    succeeded(
      await update(
        bookingForm(await bookingRow(first.id), {
          time: '09:00',
          reason: 'Просьба клиента',
        }),
      ),
    )
    const move = { date: day(0), time: '20:00', reason: 'Просьба клиента' }
    const { errors } = await changesNothing(() =>
      update(bookingForm(far, move)),
    )
    assert.match(errors?.overReason ?? '', /3-я публикация/)
    succeeded(await update(bookingForm(far, { ...move, ...OVER })))
    assert.deepEqual((await eventsOf(name)).map((e) => e.kind).sort(), [
      'moved',
      'moved',
      'over',
    ])
    // Рекламодатель видит перенос, но не то, что он сверх правил.
    const seen = await as(client.user, () => bookingsBetween(day(0), day(0)))
    assert.deepEqual(
      seen.find((b) => b.id === far.id)?.events.map((e) => e.kind),
      ['moved'],
    )
  })
})

describe('одновременно', () => {
  it('две брони на последнее место — проходит одна', async () => {
    const { name, post, story } = await channel({ dailyLimit: '1' })
    const states = await during(
      (tx) =>
        tx.query(
          `select pg_advisory_xact_lock(hashtextextended('channel:' || $1, 0))`,
          [name],
        ),
      () => Promise.all([book(post, '10:00'), book(story, '18:00')]),
      2,
    )
    assert.equal(states.filter((s) => s.ok).length, 1, JSON.stringify(states))
    assert.match(states.find((s) => !s.ok)?.error ?? '', /ещё раз/)
    assert.equal((await onChannel(name)).length, 1)
  })

  it('канал закрыли, пока бронь записывалась, — отказ', async () => {
    // Лимит уже превышен с причиной: она закрытый день не открывает.
    const { name, post } = await channel({ dailyLimit: '1' })
    succeeded(await book(post, '20:00'))
    for (const act of [
      () => book(post, '10:00', OVER),
      () => order([slot(post, day(0))], OVER),
    ]) {
      const state = await during(async (tx) => {
        await tx.query(
          `select pg_advisory_xact_lock(hashtextextended('channel:' || $1, 0))`,
          [name],
        )
        await tx.query(
          `insert into channel_blocks (channel, start_date, end_date, reason, created_by)
             values ($1, $2, $2, 'Срочно', 'тест') on conflict do nothing`,
          [name, day(0)],
        )
      }, act)
      assert.match(state.error ?? state.errors?.date ?? '', /ещё раз|закрыт/)
      assert.equal((await onChannel(name)).length, 1)
      await getDb().delete(channelBlocks).where(eq(channelBlocks.channel, name))
    }
  })
})

describe('настройка', () => {
  it('без правил и у другого канала ничего не ограничено', async () => {
    const { post } = await channel()
    await channel({ dailyLimit: '1', minInterval: '60' })
    for (const time of ['10:00', '10:01', '10:02']) {
      succeeded(await book(post, time))
    }
  })

  it('пустое поле снимает правило', async () => {
    const { name, post } = await channel({ dailyLimit: '1', minInterval: '60' })
    succeeded(await setRules(name, {}))
    succeeded(await book(post, '10:00'))
    succeeded(await book(post, '10:01'))
  })

  it('неверные значения и чужой канал не записываются', async () => {
    const { name } = await channel()
    for (const bad of ['0', '-1', '1,5', 'мусор', '1001']) {
      const { errors } = await changesNothing(() =>
        setRules(name, { dailyLimit: bad }),
      )
      assert.ok(errors?.dailyLimit, bad)
    }
    const long = await changesNothing(() =>
      setRules(name, { minInterval: '1441' }),
    )
    assert.ok(long.errors?.minInterval)
    assert.ok((await changesNothing(() => setRules('Нет такого', {}))).error)
    const back = await changesNothing(() => block(name, day(2), day(1)))
    assert.ok(back.errors?.endDate)
    const past = await changesNothing(() => block(name, '2020-01-01'))
    assert.ok(past.errors?.endDate)
    const silent = await changesNothing(() => block(name, day(1), day(1), ''))
    assert.ok(silent.errors?.reason)
    succeeded(await block(name, day(1)))
    const twice = await changesNothing(() => block(name, day(1)))
    assert.match(twice.errors?.startDate ?? '', /уже закрыт/)
  })

  it('viewer и рекламодатель правила не меняют', async () => {
    const { name } = await channel()
    const viewer = await person('viewer')
    for (const who of [viewer, client.user]) {
      await forbidden(who, () =>
        saveChannelRule({}, formData({ channel: name, dailyLimit: '1' })),
      )
      await forbidden(who, () =>
        blockChannel(
          {},
          formData({
            channel: name,
            startDate: day(0),
            endDate: day(0),
            reason: 'x',
          }),
        ),
      )
      await forbidden(who, () => unblockChannel(crypto.randomUUID()))
    }
    await forbidden(client.user, listChannels)
  })
})
