import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { eq } from 'drizzle-orm'
import { getDb } from '@/db'
import { orderCosts, orders } from '@/db/schema'
import { addCost, deleteCost, setCostApproved } from '@/app/actions/costs'
import { cancelOrder, removeOrderItem } from '@/app/actions/orders'
import { costsOf, costsTotal } from '@/lib/data/costs'
import { contractFinance } from '@/lib/data/finance'
import { orderPlan } from '@/lib/data/plans'
import type { Role } from '@/lib/roles'
import { addDays, todayTashkent } from '@/lib/week'
import { openFile } from './db/market'
import {
  as,
  assign,
  brand,
  changesNothing,
  day,
  during,
  file,
  forbidden,
  pack,
  formData,
  format,
  person,
  placed,
  service,
  setupStand,
  slot,
  succeeded,
} from './db/stand'
import { deleted } from './stubs/blob'

/* Прямые затраты: кто видит, кто вносит и что они не дают стереть. */

type Person = Awaited<ReturnType<typeof person>>
const staff = {} as Record<Role, Person>
setupStand(async () => {
  for (const role of [
    'admin',
    'director',
    'manager',
    'finance',
    'editor',
    'viewer',
  ] as const) {
    staff[role] = await person(role)
  }
})

const today = todayTashkent()

/** Заказ клиента этого менеджера: публикация и услуга. */
async function deal() {
  const client = await brand()
  await assign(client, staff.manager)
  const plan = await placed(client, staff.admin, [
    slot(await format(), day(0)),
    service(await format({ kind: 'service' })),
  ])
  return { client, plan }
}
type Plan = Awaited<ReturnType<typeof deal>>['plan']

const costForm = (orderId: string, more: Record<string, string> = {}) =>
  formData({
    requestKey: crypto.randomUUID(),
    orderId,
    itemId: 'order',
    category: 'production',
    amount: '271 828,50',
    spentOn: today,
    supplier: 'СЕКРЕТ-поставщик',
    basis: 'СЕКРЕТ-акт',
    file: '',
    ...more,
  })

const rowsOf = (orderId: string) =>
  getDb().select().from(orderCosts).where(eq(orderCosts.orderId, orderId))

async function spend(orderId: string, more: Record<string, string> = {}) {
  succeeded(await as(staff.finance, () => addCost({}, costForm(orderId, more))))
  return (await rowsOf(orderId)).at(-1)!
}

const seen = (plan: Plan) => ({
  items: plan.items.map((i) => i.id),
  done: [],
  paid: [],
})

describe('кто видит затраты', () => {
  it('admin, директор и финансы — да, остальные — ни строки', async () => {
    const { client, plan } = await deal()
    const scan = { ...file(), pathname: `costs/${crypto.randomUUID()}.pdf` }
    await spend(plan.order.id, { file: JSON.stringify(scan) })
    const target = { orderId: plan.order.id }
    for (const role of ['admin', 'director', 'finance'] as const) {
      const [row] = await as(staff[role], () => costsOf(target))
      assert.equal(row.amount, '271828.50', role)
      assert.equal(await openFile(staff[role], scan.pathname), 200, role)
      const byContract = await as(staff[role], () =>
        costsOf({ contractId: client.contract.id }),
      )
      assert.deepEqual(byContract, [row], role)
    }
    const buyer = await person('advertiser', client.id)
    for (const user of [staff.manager, staff.editor, staff.viewer, buyer]) {
      await forbidden(user, () => costsOf(target))
      await forbidden(user, () => costsOf({ contractId: client.contract.id }))
      assert.equal(await openFile(user, scan.pathname), 403, user.role)
    }
    // В карточке заказа и договора затрат нет даже намёком.
    for (const user of [staff.manager, staff.viewer, buyer]) {
      const json = JSON.stringify(
        await as(user, async () => [
          await orderPlan(plan.order.id),
          await contractFinance(client.contract.id),
        ]),
      )
      assert.ok(json.includes(plan.order.id))
      assert.ok(!/СЕКРЕТ|271828|costs\//.test(json), user.role)
    }
  })

  it('итог по всем заказам — им же, неподтверждённые отдельно', async () => {
    const before = await as(staff.finance, costsTotal)
    const [one, two] = [await deal(), await deal()]
    const cost = await spend(one.plan.order.id, { amount: '100,50' })
    await spend(two.plan.order.id, { amount: '200' })
    succeeded(await as(staff.director, () => setCostApproved(cost.id, true)))
    for (const role of ['admin', 'director', 'finance'] as const) {
      const after = await as(staff[role], costsTotal)
      assert.equal(after.total - before.total, 300.5, role)
      assert.equal(after.pending - before.pending, 200, role)
    }
    const buyer = await person('advertiser', one.client.id)
    for (const user of [staff.manager, staff.editor, staff.viewer, buyer]) {
      await forbidden(user, costsTotal)
    }
  })

  it('затраты чужого договора и заказа не подмешиваются', async () => {
    const [one, two] = [await deal(), await deal()]
    await spend(one.plan.order.id)
    await as(staff.finance, async () => {
      assert.deepEqual(await costsOf({ orderId: two.plan.order.id }), [])
      assert.deepEqual(
        await costsOf({ contractId: two.client.contract.id }),
        [],
      )
      assert.deepEqual(await costsOf({ orderId: 'мусор' }), [])
    })
  })
})

describe('начислено', () => {
  it('одно и то же в карточке заказа и на странице договора', async () => {
    const client = await brand()
    const [one, two, extra] = [
      await format(),
      await format(),
      await format({ kind: 'service' }),
    ]
    const box = await pack([one, two])
    // Сумма пакета на публикации поровну не делится.
    const plan = await placed(client, staff.admin, [
      {
        ...slot(one, day(1)),
        id: box.id,
        kind: 'package',
        slots: [
          { formatId: one.id, date: day(1) },
          { formatId: two.id, date: day(2) },
        ],
        amount: 1_000_001,
      },
      service(extra),
    ])
    await as(staff.finance, async () => {
      const card = await orderPlan(plan.order.id)
      const contract = await contractFinance(client.contract.id)
      const [row] = contract!.orders
      assert.ok(card!.summary.total > 1_000_001)
      assert.equal(row.id, plan.order.id)
      assert.equal(row.total, card!.summary.total)
    })
  })
})

describe('внести затрату', () => {
  it('записывает всё, что ввели, и ждёт подтверждения', async () => {
    const { plan } = await deal()
    const row = await spend(plan.order.id, { itemId: plan.items[1].id })
    assert.equal(row.orderItemId, plan.items[1].id)
    assert.equal(row.amount, '271828.50')
    assert.equal(row.spentOn, today)
    assert.equal(row.supplier, 'СЕКРЕТ-поставщик')
    assert.equal(row.createdBy, staff.finance.name)
    assert.equal(row.approvedAt, null)
    const whole = (await spend(plan.order.id), await rowsOf(plan.order.id))
    assert.ok(whole.some((r) => r.orderItemId === null))
  })

  it('неверные поля называет и ничего не пишет', async () => {
    const { plan } = await deal()
    const cases: [string, Record<string, string>][] = [
      ['amount', { amount: '' }],
      ['amount', { amount: '0' }],
      ['amount', { amount: '-5' }],
      ['category', { category: 'зарплата' }],
      ['amount', { amount: '99999999999999' }],
      ['spentOn', { spentOn: '' }],
      ['spentOn', { spentOn: '2026-02-31' }],
      ['spentOn', { spentOn: '0000-01-01' }],
      ['spentOn', { spentOn: addDays(today, 1) }],
      ['basis', { basis: ' ' }],
    ]
    for (const [field, more] of cases) {
      const state = await as(staff.finance, () =>
        changesNothing(() => addCost({}, costForm(plan.order.id, more))),
      )
      assert.deepEqual(Object.keys(state.errors ?? {}), [field])
    }
  })

  it('чужая позиция и отменённый заказ — отказ', async () => {
    const [one, two] = [await deal(), await deal()]
    for (const fd of [
      costForm(one.plan.order.id, { itemId: two.plan.items[0].id }),
      costForm(crypto.randomUUID()),
      costForm('мусор'),
    ]) {
      const state = await as(staff.finance, () =>
        changesNothing(() => addCost({}, fd)),
      )
      assert.ok(state.error, JSON.stringify(state))
    }
  })

  it('двойной клик и повтор той же формы — одна запись', async () => {
    const { plan } = await deal()
    const scan = { ...file(), pathname: `costs/${crypto.randomUUID()}.pdf` }
    const fd = costForm(plan.order.id, { file: JSON.stringify(scan) })
    const both = await as(staff.finance, () =>
      Promise.all([addCost({}, fd), addCost({}, fd)]),
    )
    both.forEach(succeeded)
    const again = succeeded(await as(staff.finance, () => addCost({}, fd)))
    assert.match(again.message ?? '', /уже внесена/)
    assert.equal((await rowsOf(plan.order.id)).length, 1)
  })

  it('менеджеру, редактору и наблюдателю закрыто', async () => {
    const { plan } = await deal()
    const row = await spend(plan.order.id)
    for (const role of ['manager', 'editor', 'viewer'] as const) {
      await forbidden(staff[role], () => addCost({}, costForm(plan.order.id)))
      await forbidden(staff[role], () => deleteCost(row.id))
      await forbidden(staff[role], () => setCostApproved(row.id, true))
    }
    await forbidden(staff.finance, () => setCostApproved(row.id, true))
  })
})

describe('подтвердить и удалить', () => {
  it('директор подтверждает; повтор чужую подпись не меняет', async () => {
    const { plan } = await deal()
    const { id } = await spend(plan.order.id)
    succeeded(await as(staff.director, () => setCostApproved(id, true)))
    succeeded(await as(staff.admin, () => setCostApproved(id, true)))
    const [row] = await rowsOf(plan.order.id)
    assert.equal(row.approvedBy, staff.director.name)
    succeeded(await as(staff.director, () => setCostApproved(id, false)))
    const [open] = await rowsOf(plan.order.id)
    assert.deepEqual([open.approvedBy, open.approvedAt], [null, null])
  })

  it('подтверждённую финансы не удаляют, директор — может', async () => {
    const { plan } = await deal()
    const scan = { ...file(), pathname: `costs/${crypto.randomUUID()}.pdf` }
    const { id } = await spend(plan.order.id, { file: JSON.stringify(scan) })
    succeeded(await as(staff.director, () => setCostApproved(id, true)))
    const refused = await as(staff.finance, () =>
      changesNothing(() => deleteCost(id)),
    )
    assert.match(refused.error ?? '', /подтверждена/)
    succeeded(await as(staff.director, () => deleteCost(id)))
    assert.deepEqual(deleted, [scan.pathname])
    const gone = await as(staff.finance, () => deleteCost(id))
    assert.match(gone.error ?? '', /уже удалена/)
    const late = await as(staff.director, () => setCostApproved(id, true))
    assert.match(late.error ?? '', /уже удалена/)
  })

  it('документ чужой затраты не присвоить, а значит, и не стереть', async () => {
    const { plan } = await deal()
    const scan = { ...file(), pathname: `costs/${crypto.randomUUID()}.pdf` }
    const { id } = await spend(plan.order.id, { file: JSON.stringify(scan) })
    succeeded(await as(staff.director, () => setCostApproved(id, true)))
    // Тот же путь в новой записи: удалив её, стёрли бы подтверждённый документ.
    const taken = await as(staff.finance, () =>
      changesNothing(() =>
        addCost({}, costForm(plan.order.id, { file: JSON.stringify(scan) })),
      ),
    )
    assert.match(taken.error ?? '', /уже приложен/)
    // Записи без документа друг другу не мешают.
    await spend(plan.order.id)
    await spend(plan.order.id)
  })

  it('свою неподтверждённую финансы удаляют', async () => {
    const { plan } = await deal()
    const { id } = await spend(plan.order.id)
    succeeded(await as(staff.finance, () => deleteCost(id)))
    assert.deepEqual(await rowsOf(plan.order.id), [])
  })
})

describe('отмена заказа с затратами', () => {
  it('ничего не снимает; менеджеру о затратах не говорит', async () => {
    const { plan } = await deal()
    const { id } = await spend(plan.order.id)
    const cancel = () => cancelOrder(plan.order.id, seen(plan))
    const told = await as(staff.director, () => changesNothing(cancel))
    assert.match(told.error ?? '', /внесены затраты/i)
    const hidden = await as(staff.manager, () => changesNothing(cancel))
    assert.match(hidden.error ?? '', /финансовые записи/)
    assert.doesNotMatch(hidden.error ?? '', /затрат/)
    succeeded(await as(staff.finance, () => deleteCost(id)))
    succeeded(await as(staff.manager, cancel))
  })

  it('позицию держит её затрата, а общая — только последнюю', async () => {
    const { plan } = await deal()
    const [first, second] = plan.items
    const own = await spend(plan.order.id, { itemId: first.id })
    await spend(plan.order.id)
    const remove = (id: string, items: string[]) =>
      removeOrderItem(plan.order.id, id, { ...seen(plan), items })
    const both = [first.id, second.id]
    const kept = await as(staff.director, () =>
      changesNothing(() => remove(first.id, both)),
    )
    assert.match(kept.error ?? '', /внесены затраты/i)
    const hidden = await as(staff.manager, () =>
      changesNothing(() => remove(first.id, both)),
    )
    assert.match(hidden.error ?? '', /финансовые записи, снять позицию/)
    succeeded(await as(staff.manager, () => remove(second.id, both)))
    succeeded(await as(staff.finance, () => deleteCost(own.id)))
    const last = await as(staff.director, () =>
      changesNothing(() => remove(first.id, [first.id])),
    )
    assert.match(last.error ?? '', /внесены затраты/i)
  })

  it('затрату внесли, пока заказ отменяли, — заказ цел', async () => {
    const { plan } = await deal()
    const state = await during(
      async (tx) => {
        await tx.query('select 1 from orders where id = $1 for update', [
          plan.order.id,
        ])
        await tx.query(
          `insert into order_costs (order_id, category, amount, spent_on, basis, request_key, created_by)
           values ($1, 'other', 5, current_date, 'акт', gen_random_uuid(), 'тест')`,
          [plan.order.id],
        )
      },
      () => as(staff.director, () => cancelOrder(plan.order.id, seen(plan))),
    )
    assert.match(state.error ?? '', /внесены затраты/i)
    assert.equal((await rowsOf(plan.order.id)).length, 1)
  })

  it('заказ отменили, пока затрату вносили, — понятный отказ', async () => {
    const { plan } = await deal()
    const state = await during(
      async (tx) => {
        await tx.query(
          `delete from bookings where order_item_id in (select id from order_items where order_id = $1)`,
          [plan.order.id],
        )
        await tx.query('delete from orders where id = $1', [plan.order.id])
      },
      () => as(staff.finance, () => addCost({}, costForm(plan.order.id))),
    )
    assert.match(state.error ?? '', /отменили/)
    const left = await getDb()
      .select()
      .from(orders)
      .where(eq(orders.id, plan.order.id))
    assert.deepEqual(left, [])
  })
})
