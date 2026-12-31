import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { eq } from 'drizzle-orm'
import {
  addOrderItem,
  cancelOrder,
  createOrder,
  removeOrderItem,
  setPaymentDue,
  setServiceDone,
} from '@/app/actions/orders'
import { getDb } from '@/db'
import { orderItems, orderServices, orders } from '@/db/schema'
import {
  as,
  bookingRow,
  brand,
  cancelWaiting,
  changesNothing,
  day,
  during,
  file,
  forbidden,
  format,
  itemForm,
  orderForm,
  orderRows,
  pack,
  pay,
  payIn,
  person,
  placed,
  publish,
  publishIn,
  service,
  single,
  slot,
  snapshot,
  succeeded,
  setupStand,
} from './db/stand'
import { deleted } from './stubs/blob'
import { revalidated } from './stubs/cache'

let manager: Awaited<ReturnType<typeof person>>
let viewer: typeof manager
let client: Awaited<ReturnType<typeof brand>>
setupStand(async () => {
  manager = await person('manager')
  viewer = await person('viewer')
  client = await brand()
})

/** Заказ: две публикации разных форматов и услуга — три позиции. */
async function threeItems() {
  const [post, article, translation] = [
    await format(),
    await format(),
    await format({ kind: 'service' }),
  ]
  const files = [file(), file()]
  const plan = await placed(client, manager, [
    slot(post, day(0), { file: files[0] }),
    slot(article, day(0), { file: files[1] }),
    service(translation),
  ])
  return { ...plan, post, article, translation, files }
}

const remove = (
  orderId: string,
  itemId: string,
  seen: Parameters<typeof cancelOrder>[1],
) => as(manager, () => removeOrderItem(orderId, itemId, seen))
const cancel = (orderId: string, seen: Parameters<typeof cancelOrder>[1]) =>
  as(manager, () => cancelOrder(orderId, seen))
const add = (fd: FormData) => as(manager, () => addOrderItem({}, fd))
const create = (fd: FormData) => as(manager, () => createOrder({}, fd))
const markDone = (id: string, done = true) =>
  as(manager, () => setServiceDone(id, done))

const HAS_MONEY = /Есть факт выхода|Оплата изменилась/
const CHANGED = /Состав заказа изменился/
const DONE = /Уже выполнены услуги/

describe('createOrder', () => {
  it('пишет заказ целиком: сумма по прайсу со скидкой, доли, услуги, ролики', async () => {
    const [post, translation] = [
      await format({ channel: 'Канал заказа' }),
      await format({ kind: 'service' }),
    ]
    const bundle = await pack([post, translation])
    const video = file()
    const fd = orderForm(client, manager, [
      slot(post, day(0), { file: video }),
      {
        id: bundle.id,
        kind: 'package',
        slots: [{ formatId: post.id, date: day(1) }],
        services: [{ formatId: translation.id, due: day(2) }],
        amount: 3_000_000,
      },
    ])
    // Сумму первой позиции не вписываем: 1 000 000 − 10 % по договору.
    const positions = JSON.parse(String(fd.get('positions')))
    positions[0].amount = ''
    positions[1].amount = ''
    fd.set('positions', JSON.stringify(positions))
    fd.set('total', '3900000.00')
    succeeded(await create(fd))

    const [{ id }] = await getDb()
      .select({ id: orders.id })
      .from(orders)
      .where(eq(orders.requestKey, String(fd.get('requestKey'))))
    const { items, slots, services } = await orderRows(id)
    assert.deepEqual(
      items.map((i) => i.amount),
      ['900000.00', '3000000.00'],
    )
    assert.deepEqual(
      slots.map((s) => [s.amount, s.status, s.channel, s.file?.pathname]),
      [
        ['900000.00', 'received', 'Канал заказа', video.pathname],
        ['3000000.00', 'received', 'Канал заказа', undefined],
      ],
    )
    assert.deepEqual(
      services.map((s) => [s.formatId, s.dueDate]),
      [[translation.id, day(2)]],
    )
    assert.ok(revalidated.has('/orders/plans'))
  })

  it('повтор той же формы второй заказ не создаёт', async () => {
    const fd = orderForm(client, manager, [slot(await format(), day(0))])
    const first = succeeded(await create(fd))
    const again = await changesNothing(() => create(fd))
    assert.match(succeeded(again).message ?? '', /уже сохранён/)
    // По id форма открывает карточку — и после потерянного ответа тоже.
    const [order] = await getDb()
      .select({ id: orders.id })
      .from(orders)
      .where(eq(orders.requestKey, String(fd.get('requestKey'))))
    assert.equal(first.id, order.id)
    assert.equal(again.id, order.id)
  })

  it('две одновременные отправки — один заказ, обе отвечают успехом', async () => {
    const fd = orderForm(client, manager, [slot(await format(), day(0))])
    const was = await snapshot()
    // Обе уже убедились, что заказа нет, и ждут записи.
    const answers = await during(
      (tx) => tx.query('lock table orders in share mode'),
      () => Promise.all([create(fd), create(fd)]),
      2,
    )
    answers.forEach(succeeded)
    assert.equal(
      answers.filter((a) => /уже сохранён/.test(a.message ?? '')).length,
      1,
    )
    const now = await snapshot()
    assert.equal(now.orders.length, was.orders.length + 1)
    assert.equal(now.bookings.length, was.bookings.length + 1)
  })

  it('занятый слот: ошибка у своей публикации, не записано ничего', async () => {
    const [free, busy] = [await format(), await format()]
    const translation = await format({ kind: 'service' })
    await single(client, busy.id)
    const state = await changesNothing(() =>
      create(
        orderForm(client, manager, [
          slot(free, day(0), { file: file() }),
          slot(busy, day(0)),
          service(translation),
        ]),
      ),
    )
    assert.deepEqual(Object.keys(state.errors ?? {}), ['slots.1.time'])
    assert.match(state.errors?.['slots.1.time'] ?? '', /Слот занят/)
  })

  it('канал занят публикацией другого формата — тоже отказ', async () => {
    const channel = 'Канал общий'
    const [post, promo] = [await format({ channel }), await format({ channel })]
    await placed(client, manager, [slot(post, day(0))])
    const state = await changesNothing(() =>
      create(orderForm(client, manager, [slot(promo, day(0))])),
    )
    assert.match(state.errors?.['slots.0.time'] ?? '', /Канал занят/)
  })

  it('слот заняли в момент записи: от заказа не остаётся ни строки', async () => {
    const [free, busy] = [await format(), await format()]
    const fd = orderForm(client, manager, [
      // Раньше занятого: к моменту отказа эта публикация уже вставлена.
      slot(free, day(0), { file: file(), time: '09:00' }),
      slot(busy, day(0)),
      service(await format({ kind: 'service' })),
    ])
    const was = await snapshot()
    const state = await during(
      (tx) =>
        tx.query(
          `insert into bookings (date, time, format_id, created_by)
           values ($1, '12:00', $2, 'соседняя вкладка')`,
          [day(0), busy.id],
        ),
      () => create(fd),
    )
    assert.match(state.errors?.['slots.1.time'] ?? '', /Слот занят/)
    const now = await snapshot()
    assert.equal(now.bookings.length, was.bookings.length + 1)
    // В журнале — только бронь соседней вкладки.
    assert.equal(now.audit_log.length, was.audit_log.length + 1)
    const rest = { bookings: 0, audit_log: 0 }
    assert.deepEqual({ ...now, ...rest }, { ...was, ...rest })
  })

  it('канал формата сменили в момент записи — в брони уже новый', async () => {
    const post = await format({ channel: 'Канал старый' })
    const fd = orderForm(client, manager, [slot(post, day(0))])
    succeeded(
      await during(
        (tx) =>
          tx.query(
            `update placement_formats set channel = 'Канал новый' where id = $1`,
            [post.id],
          ),
        () => create(fd),
      ),
    )
    const [order] = await getDb()
      .select()
      .from(orders)
      .where(eq(orders.requestKey, String(fd.get('requestKey'))))
    assert.equal((await orderRows(order.id)).slots[0].channel, 'Канал новый')
  })
})

describe('addOrderItem', () => {
  it('добавляет позицию последней, клиент и договор — из заказа', async () => {
    const plan = await threeItems()
    const stranger = await brand()
    succeeded(
      await add(
        itemForm(plan.id, slot(await format(), day(3)), {
          advertiserId: stranger.id,
          contractId: stranger.contract.id,
          campaignName: 'Чужая',
        }),
      ),
    )
    const now = await orderRows(plan.id)
    assert.deepEqual(
      now.items.map((i) => i.position),
      [0, 1, 2, 3],
    )
    const added = now.slots.at(-1)
    assert.equal(added?.advertiserId, client.id)
    assert.equal(added?.contractId, client.contract.id)
    assert.equal(added?.campaignName, 'Весна')
  })

  it('повтор отправки вторую позицию не создаёт', async () => {
    const plan = await threeItems()
    const fd = itemForm(plan.id, slot(await format(), day(3)))
    succeeded(await add(fd))
    const again = await changesNothing(() => add(fd))
    assert.match(succeeded(again).message ?? '', /уже добавлена/)
  })

  it('две одновременные отправки — одна позиция, обе отвечают успехом', async () => {
    const plan = await threeItems()
    // Услуга: занятого слота, который остановил бы вторую, здесь нет.
    const fd = itemForm(plan.id, service(plan.translation))
    const answers = await during(
      (tx) =>
        tx.query('select 1 from orders where id = $1 for update', [plan.id]),
      () => Promise.all([add(fd), add(fd)]),
      2,
    )
    answers.forEach(succeeded)
    assert.equal(
      answers.filter((a) => /уже добавлена/.test(a.message ?? '')).length,
      1,
    )
    assert.equal((await orderRows(plan.id)).items.length, 4)
  })

  it('две разные позиции одновременно встают друг за другом', async () => {
    const plan = await threeItems()
    const forms = [
      itemForm(plan.id, slot(await format(), day(3))),
      itemForm(plan.id, slot(await format(), day(3))),
    ]
    const answers = await during(
      (tx) =>
        tx.query('select 1 from orders where id = $1 for update', [plan.id]),
      () => Promise.all(forms.map(add)),
      2,
    )
    answers.forEach(succeeded)
    assert.deepEqual(
      (await orderRows(plan.id)).items.map((i) => i.position),
      [0, 1, 2, 3, 4],
    )
  })

  it('занятый слот не оставляет ни позиции, ни услуг', async () => {
    const plan = await threeItems()
    const [post, translation] = [
      await format(),
      await format({ kind: 'service' }),
    ]
    const bundle = await pack([post, translation])
    const fd = itemForm(plan.id, {
      id: bundle.id,
      kind: 'package',
      slots: [{ formatId: post.id, date: day(4), file: file() }],
      services: [{ formatId: translation.id, due: day(4) }],
      amount: 100,
    })
    const was = await snapshot()
    const state = await during(
      (tx) =>
        tx.query(
          `insert into bookings (date, time, format_id, created_by)
           values ($1, '12:00', $2, 'соседняя вкладка')`,
          [day(4), post.id],
        ),
      () => add(fd),
    )
    assert.match(state.errors?.['slots.0.time'] ?? '', /Слот занят/)
    const now = await snapshot()
    // В журнале — только бронь соседней вкладки.
    assert.equal(now.audit_log.length, was.audit_log.length + 1)
    const rest = { bookings: 0, audit_log: 0 }
    assert.deepEqual({ ...now, ...rest }, { ...was, ...rest })
  })

  it('заказ отменили, пока добавляли, — «Заказ не найден»', async () => {
    const plan = await placed(client, manager, [
      service(await format({ kind: 'service' })),
    ])
    const fd = itemForm(plan.id, slot(await format(), day(3)))
    const state = await during(
      (tx) => tx.query('delete from orders where id = $1', [plan.id]),
      () => add(fd),
    )
    assert.match(state.error ?? '', /Заказ не найден/)
    assert.deepEqual((await orderRows(plan.id)).items, [])
  })
})

describe('снятие позиции и отмена', () => {
  it('позиция уходит с публикацией и файлом, остальные остаются', async () => {
    const plan = await threeItems()
    succeeded(await remove(plan.id, plan.items[0].id, plan.seen))
    const now = await orderRows(plan.id)
    assert.deepEqual(now.items, plan.items.slice(1))
    assert.deepEqual(now.slots, plan.slots.slice(1))
    assert.deepEqual(now.services, plan.services)
    assert.deepEqual(deleted, [plan.files[0].pathname])
    assert.ok(revalidated.has('/orders/plans'))
  })

  it('последняя позиция уносит заказ', async () => {
    const plan = await placed(client, manager, [slot(await format(), day(0))])
    const state = await remove(plan.id, plan.items[0].id, plan.seen)
    assert.match(succeeded(state).message ?? '', /отменён/)
    assert.equal((await orderRows(plan.id)).order, undefined)
  })

  it('отмена снимает всё вместе с файлами', async () => {
    const plan = await threeItems()
    succeeded(await cancel(plan.id, plan.seen))
    const now = await orderRows(plan.id)
    assert.equal(now.order, undefined)
    assert.equal(await bookingRow(plan.slots[0].id), undefined)
    assert.deepEqual(
      [...deleted].sort(),
      plan.files.map((f) => f.pathname).sort(),
    )
  })

  for (const [what, write] of [
    ['выплата', pay],
    ['факт', publish],
  ] as const) {
    it(`${what}: позиция и заказ остаются целиком`, async () => {
      const plan = await threeItems()
      await write(plan.slots[1].id)
      const refusals = await changesNothing(async () => [
        await remove(plan.id, plan.items[1].id, plan.seen),
        // Запись — у второй позиции, первая с услугой тоже не снимаются.
        await cancel(plan.id, plan.seen),
      ])
      for (const { error } of refusals) assert.match(error ?? '', HAS_MONEY)
    })

    it(`${what} у другой позиции снять эту не мешает`, async () => {
      const plan = await threeItems()
      await write(plan.slots[1].id)
      succeeded(await remove(plan.id, plan.items[0].id, plan.seen))
      assert.deepEqual((await orderRows(plan.id)).slots, [plan.slots[1]])
    })
  }

  for (const [what, write] of [
    ['выплата', payIn],
    ['факт', publishIn],
  ] as const) {
    it(`${what} в открытой транзакции не теряется`, async () => {
      for (const act of [
        (p: Awaited<ReturnType<typeof threeItems>>) =>
          remove(p.id, p.items[0].id, p.seen),
        (p: Awaited<ReturnType<typeof threeItems>>) => cancel(p.id, p.seen),
      ]) {
        const plan = await threeItems()
        const { error } = await during(
          (tx) => write(tx, plan.slots[0].id),
          () => act(plan),
        )
        assert.match(error ?? '', HAS_MONEY)
        const { items, slots } = await orderRows(plan.id)
        assert.deepEqual([items, slots], [plan.items, plan.slots])
        assert.deepEqual(deleted, [])
      }
    })
  }

  it('услугу выполняют в открытой транзакции — отказ', async () => {
    const plan = await threeItems()
    const { error } = await during(
      (tx) =>
        tx.query('update order_services set done_at = now() where id = $1', [
          plan.services[0].id,
        ]),
      () => cancel(plan.id, plan.seen),
    )
    assert.match(error ?? '', DONE)
    const now = await orderRows(plan.id)
    assert.deepEqual([now.items, now.slots], [plan.items, plan.slots])
    assert.ok(now.services[0].doneAt)
  })

  it('позицию добавляют в открытой транзакции — отмена её замечает', async () => {
    const plan = await threeItems()
    const { error } = await during(
      (tx) =>
        tx.query(
          `insert into order_items (order_id, format_id, quantity, name, amount, position)
           values ($1, $2, 1, 'Новая', 1, 9)`,
          [plan.id, plan.post.id],
        ),
      () => cancel(plan.id, plan.seen),
    )
    assert.match(error ?? '', CHANGED)
    const now = await orderRows(plan.id)
    assert.equal(now.items.length, 4)
    assert.deepEqual(now.slots, plan.slots)
  })

  it('сбой на середине: публикации уже удалены — возвращается всё', async () => {
    const plan = await threeItems()
    await changesNothing(() =>
      assert.rejects(
        during(
          // Публикации удаляются раньше позиций, на позиции — остановка.
          (tx) =>
            tx.query('select 1 from order_items where id = $1 for key share', [
              plan.items[0].id,
            ]),
          () => cancel(plan.id, plan.seen),
          1,
          cancelWaiting,
        ),
        // 57014 — запрос отменён: до блокировки дошли, а не отказали раньше.
        { code: '57014' },
      ),
    )
  })
})

describe('устаревшее окно подтверждения', () => {
  it('добавили позицию: отказ, со свежим составом — снимается', async () => {
    const plan = await threeItems()
    succeeded(await add(itemForm(plan.id, slot(await format(), day(3)))))
    const refusals = await changesNothing(async () => [
      await cancel(plan.id, plan.seen),
      await remove(plan.id, plan.items[0].id, plan.seen),
    ])
    for (const { error } of refusals) assert.match(error ?? '', CHANGED)
    succeeded(await cancel(plan.id, (await orderRows(plan.id)).seen))
  })

  it('позицию сняли: окно с прежним составом получает отказ', async () => {
    const plan = await threeItems()
    succeeded(await remove(plan.id, plan.items[0].id, plan.seen))
    deleted.length = 0
    const { error } = await changesNothing(() => cancel(plan.id, plan.seen))
    assert.match(error ?? '', CHANGED)
  })

  it('одну позицию сменили другой: число то же, состав — нет', async () => {
    const plan = await threeItems()
    succeeded(await add(itemForm(plan.id, slot(await format(), day(3)))))
    const { seen } = await orderRows(plan.id)
    succeeded(await remove(plan.id, plan.items[0].id, seen))
    deleted.length = 0
    const { error } = await changesNothing(() => cancel(plan.id, plan.seen))
    assert.match(error ?? '', CHANGED)
  })

  it('выполнили услугу: отказ с её названием, потом — снимается', async () => {
    const plan = await threeItems()
    succeeded(await markDone(plan.services[0].id))
    const { error } = await changesNothing(() => cancel(plan.id, plan.seen))
    assert.match(error ?? '', DONE)
    assert.ok(error?.includes(plan.translation.name))
    succeeded(await cancel(plan.id, (await orderRows(plan.id)).seen))
  })

  it('выполнили другую услугу, чем видел сотрудник, — отказ', async () => {
    const [a, b] = [
      await format({ kind: 'service' }),
      await format({ kind: 'service' }),
    ]
    const plan = await placed(client, manager, [service(a), service(b)])
    succeeded(await markDone(plan.services[0].id))
    const { seen } = await orderRows(plan.id)
    succeeded(await markDone(plan.services[0].id, false))
    succeeded(await markDone(plan.services[1].id))
    const { error } = await changesNothing(() => cancel(plan.id, seen))
    assert.match(error ?? '', DONE)
  })

  it('пустой и испорченный список увиденного — отказ, а не отмена', async () => {
    const plan = await threeItems()
    for (const seen of [
      { items: [], done: [] },
      undefined,
      { items: 'все', done: 1 },
      { items: [null, 'x', { id: 1 }], done: [] },
    ]) {
      const { error } = await changesNothing(() =>
        // Аргументы действия приходят из браузера: типы там не действуют.
        cancel(plan.id, seen as unknown as typeof plan.seen),
      )
      assert.match(error ?? '', CHANGED)
    }
  })

  it('позиция чужого заказа по своему номеру не снимается', async () => {
    const [mine, other] = [await threeItems(), await threeItems()]
    const { error } = await changesNothing(() =>
      remove(mine.id, other.items[0].id, mine.seen),
    )
    assert.match(error ?? '', /Позиция не найдена/)
  })
})

describe('setServiceDone', () => {
  it('повторная отметка не меняет, кто и когда отметил первым', async () => {
    const plan = await threeItems()
    const { id } = plan.services[0]
    succeeded(await markDone(id))
    const [first] = await getDb()
      .select()
      .from(orderServices)
      .where(eq(orderServices.id, id))
    assert.equal(first.doneBy, manager.name)

    const second = await person('admin')
    succeeded(
      await changesNothing(() => as(second, () => setServiceDone(id, true))),
    )
    succeeded(await markDone(id, false))
    assert.equal((await orderRows(plan.id)).services[0].doneAt, null)
  })

  it('услуги уже нет — ошибка, а не успех', async () => {
    const { error } = await markDone(crypto.randomUUID())
    assert.match(error ?? '', /Услуга не найдена/)
  })
})

describe('viewer и advertiser заказы не меняют', () => {
  for (const role of ['viewer', 'advertiser'] as const) {
    it(role, async () => {
      const plan = await threeItems()
      const who = role === 'viewer' ? viewer : client.user
      const fresh = await format()
      await forbidden(who, () =>
        createOrder({}, orderForm(client, manager, [slot(fresh, day(5))])),
      )
      await forbidden(who, () =>
        addOrderItem({}, itemForm(plan.id, slot(fresh, day(5)))),
      )
      // Повтор чужой отправки: в ответе были бы номер и сумма заказа.
      const sent = orderForm(client, manager, [slot(fresh, day(6))])
      const added = itemForm(plan.id, slot(fresh, day(7)))
      succeeded(await create(sent))
      succeeded(await add(added))
      await forbidden(who, () => createOrder({}, sent))
      await forbidden(who, () => addOrderItem({}, added))
      await forbidden(who, () =>
        removeOrderItem(plan.id, plan.items[0].id, plan.seen),
      )
      await forbidden(who, () => cancelOrder(plan.id, plan.seen))
      await forbidden(who, () => setServiceDone(plan.services[0].id, true))
    })
  }

  it('менеджера понизили: прежняя cookie прав не даёт', async () => {
    const plan = await threeItems()
    const former = await person('viewer')
    await forbidden({ id: former.id, role: 'admin' }, () =>
      cancelOrder(plan.id, plan.seen),
    )
    assert.equal(
      (
        await getDb()
          .select()
          .from(orderItems)
          .where(eq(orderItems.orderId, plan.id))
      ).length,
      3,
    )
  })
})

describe('«Оплатить до»', () => {
  const dueOf = async (id: string) => (await orderRows(id)).order.paymentDue

  it('пишется с заказом; пусто — срока нет', async () => {
    const post = await format()
    for (const [paymentDue, saved] of [
      ['2027-03-01', '2027-03-01'],
      ['', null],
    ] as const) {
      const fd = orderForm(client, manager, [slot(post, day(saved ? 0 : 1))], {
        paymentDue,
      })
      succeeded(await create(fd))
      const [order] = await getDb()
        .select()
        .from(orders)
        .where(eq(orders.requestKey, String(fd.get('requestKey'))))
      assert.equal(order.paymentDue, saved)
    }
  })

  it('несуществующая дата — ошибка у поля, заказа нет', async () => {
    const fd = orderForm(client, manager, [slot(await format(), day(0))], {
      paymentDue: '2027-02-30',
    })
    const { errors } = await changesNothing(() => create(fd))
    assert.match(errors?.paymentDue ?? '', /Неверная дата/)
  })

  it('меняется и убирается; неверная дата и чужие роли — нет', async () => {
    const plan = await threeItems()
    const set = (id: string, due: string) =>
      as(manager, () => setPaymentDue(id, due))
    succeeded(await set(plan.id, '2027-03-01'))
    assert.equal(await dueOf(plan.id), '2027-03-01')
    for (const [id, due, refusal] of [
      [plan.id, '2027-02-30', /Неверная дата/],
      [crypto.randomUUID(), '2027-03-01', /Заказ/],
      ['мусор', '2027-03-01', /Заказ/],
    ] as const) {
      const { error } = await changesNothing(() => set(id, due))
      assert.match(error ?? '', refusal)
    }
    for (const who of [await person('viewer'), client.user]) {
      await forbidden(who, () => setPaymentDue(plan.id, ''))
    }
    succeeded(await set(plan.id, ''))
    assert.equal(await dueOf(plan.id), null)
  })
})
