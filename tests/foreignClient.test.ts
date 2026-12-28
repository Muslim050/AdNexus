import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { eq } from 'drizzle-orm'
import { getDb } from '@/db'
import {
  bannerFacts,
  bannerPools,
  agencyBrands,
  bookingMaterials,
  clientReports,
  orderServices,
  paymentAllocations,
  payments,
} from '@/db/schema'
import { updateAdvertiser } from '@/app/actions/advertisers'
import { closeLink, linkBrand } from '@/app/actions/agencies'
import {
  createBooking,
  deleteBooking,
  setBookingStatus,
  updateBooking,
} from '@/app/actions/bookings'
import { createReport, revokeReport } from '@/app/actions/clientReports'
import { createContract, updateContract } from '@/app/actions/contracts'
import { deleteBannerFact, saveBannerFact } from '@/app/actions/bannerFacts'
import { deleteFact, saveFact } from '@/app/actions/facts'
import { reviewMaterial, uploadMaterial } from '@/app/actions/materials'
import {
  addOrderItem,
  cancelOrder,
  createOrder,
  removeOrderItem,
  setPaymentDue,
  setServiceDone,
} from '@/app/actions/orders'
import {
  addBookingPayment,
  addContractPayment,
  addOrderPayment,
  creditBooking,
  creditOrder,
  deletePayment,
  returnToAdvance,
} from '@/app/actions/payments'
import { createAdvertiserUser, updateAdvertiserUser } from '@/app/actions/users'
import type { FormState } from '@/lib/forms'
import { NOT_YOUR_CLIENT } from '@/lib/visibility'
import { addDays, todayTashkent } from '@/lib/week'
import { linked, sale } from './db/market'
import {
  as,
  assign,
  bookingForm,
  bookingRow,
  brand,
  changesNothing,
  day,
  file,
  forbidden,
  format,
  formData,
  itemForm,
  orderForm,
  person,
  placed,
  service,
  setupStand,
  single,
  slot,
  succeeded,
} from './db/stand'

/* Менеджер меняет только своих клиентов: чужой договор — чужие деньги. */

type Person = Awaited<ReturnType<typeof person>>
let admin: Person
setupStand(async () => {
  admin = await person('admin')
})

const today = todayTashkent()

/**
 * Бренд идёт по договору агентства. За бренд отвечает один менеджер, за
 * агентство — другой: публикации, заказы и деньги — второго.
 */
async function shared() {
  const { media, client, link, buyer } = await linked()
  const [brandLead, agencyLead] = [
    await person('manager'),
    await person('manager'),
  ]
  await assign(client, brandLead)
  await assign(media, agencyLead)
  const mark = crypto.randomUUID().slice(0, 8)
  const sold = await sale(buyer, mark, 5_000_000, admin)
  const work = await format({ kind: 'service' })
  const services = await placed(buyer, admin, [service(work)])
  const db = getDb()
  const [material] = await db
    .insert(bookingMaterials)
    .values({
      bookingId: sold.plan.slots[0].id,
      version: 1,
      file: file(),
      createdBy: 'тест',
    })
    .returning()
  const [payment] = await db
    .select()
    .from(payments)
    .where(eq(payments.contractId, sold.contractId))
  const [allocation] = await db
    .select()
    .from(paymentAllocations)
    .where(eq(paymentAllocations.paymentId, payment.id))
  succeeded(
    await as(admin, () =>
      createReport({}, reportForm({ contractId: sold.contractId })),
    ),
  )
  const [report] = await db
    .select()
    .from(clientReports)
    .where(eq(clientReports.contractId, sold.contractId))
  const [done] = await db
    .select()
    .from(orderServices)
    .where(eq(orderServices.id, services.services[0].id))
  const [place] = await db
    .insert(bannerPools)
    .values({ place: `Место ${mark}`, device: 'mobile', updatedBy: 'тест' })
    .returning()
  const [show] = await db
    .insert(orderServices)
    .values({
      orderItemId: services.items[0].id,
      formatId: work.id,
      name: 'Баннер',
      quantity: 1,
      startDate: today,
      dueDate: today,
      poolId: place.id,
      poolLoad: 1000,
    })
    .returning()
  const [shown] = await db
    .insert(bannerFacts)
    .values({
      serviceId: show.id,
      version: 1,
      impressions: 10,
      measuredOn: today,
      source: 'тест',
      requestKey: crypto.randomUUID(),
      createdBy: 'тест',
    })
    .returning()
  return {
    show,
    shown,
    media,
    client,
    link,
    buyer,
    brandLead,
    agencyLead,
    ...sold,
    material,
    payment,
    allocation,
    report,
    service: done,
    /** Свободный формат для новых броней и позиций. */
    spare: await format(),
  }
}

const reportForm = (target: Record<string, string>) =>
  formData({ requestKey: crypto.randomUUID(), days: '90', note: '', ...target })
const paymentForm = (target: Record<string, string>) =>
  formData({
    requestKey: crypto.randomUUID(),
    amount: '1000',
    date: today,
    time: '00:00',
    comment: '',
    ...target,
  })
const account = (more: Record<string, string>) =>
  formData({
    login: `client-${crypto.randomUUID().slice(0, 8)}`,
    password: 'Test-pass-2026',
    firstName: 'Имя',
    lastName: 'Фамилия',
    phone: '+998901234567',
    email: '',
    status: 'active',
    ...more,
  })
const client = (c: { id: string; name: string }) =>
  formData({ id: c.id, name: c.name, status: 'active', color: '#0E7745' })

type World = Awaited<ReturnType<typeof shared>>

const showsForm = (w: World, requestKey: string = crypto.randomUUID()) =>
  formData({
    serviceId: w.show.id,
    requestKey,
    impressions: '20',
    measuredOn: today,
    source: 'счётчик',
  })

/** Каждое действие, которое трогает клиента или его деньги. */
const ACTIONS: Record<string, (w: World) => Promise<FormState>> = {
  'поступление по договору': (w) =>
    addContractPayment({}, paymentForm({ contractId: w.contractId })),
  'поступление по брони': (w) =>
    addBookingPayment({}, paymentForm({ bookingId: w.post.id })),
  'поступление по заказу': (w) =>
    addOrderPayment({}, paymentForm({ orderId: w.plan.id })),
  'зачесть аванс в заказ': (w) => creditOrder(w.plan.id),
  'зачесть аванс в бронь': (w) => creditBooking(w.post.id),
  'новая позиция': (w) =>
    addOrderItem({}, itemForm(w.plan.id, slot(w.spare, day(3)))),
  // Повтор формы отвечает суммой позиции — чужому не должен.
  'повтор позиции': (w) =>
    addOrderItem(
      {},
      itemForm(w.plan.id, slot(w.spare, day(3)), {
        requestKey: w.plan.items[0].id,
      }),
    ),
  'снять позицию': (w) =>
    removeOrderItem(w.plan.id, w.plan.items[0].id, w.plan.seen),
  'отменить заказ': (w) => cancelOrder(w.plan.id, w.plan.seen),
  'срок оплаты': (w) => setPaymentDue(w.plan.id, day(1)),
  'услуга выполнена': (w) => setServiceDone(w.service.id, true),
  'правка брони': async (w) =>
    updateBooking(
      {},
      bookingForm(await bookingRow(w.post.id), { campaignName: 'Моя' }),
    ),
  'статус брони': (w) => setBookingStatus(w.post.id, 'active'),
  'снять бронь': (w) => deleteBooking(w.post.id, [w.allocation.id]),
  'внести факт': (w) =>
    saveFact(
      {},
      formData({ bookingId: w.post.id, outcome: 'missed', comment: 'нет' }),
    ),
  'удалить факт': (w) => deleteFact(w.post.id),
  'внести показы баннера': (w) => saveBannerFact({}, showsForm(w)),
  // Ответ повтора называет число — чужому не должен.
  'повтор показов баннера': (w) =>
    saveBannerFact({}, showsForm(w, w.shown.requestKey)),
  'удалить показы баннера': (w) => deleteBannerFact(w.show.id, w.shown.id),
  'загрузить материал': (w) =>
    uploadMaterial(
      {},
      formData({
        bookingId: w.plan.slots[0].id,
        file: JSON.stringify(file()),
      }),
    ),
  'согласовать материал': (w) =>
    reviewMaterial(
      {},
      formData({
        materialId: w.material.id,
        seen: 'pending',
        decision: 'approved',
      }),
    ),
  'отчёт по договору': (w) =>
    createReport({}, reportForm({ contractId: w.contractId })),
  'отчёт по заказу': (w) =>
    createReport({}, reportForm({ orderId: w.plan.id })),
  'отозвать отчёт': (w) => revokeReport(w.report.id),
  'правка договора': (w) =>
    updateContract(
      {},
      formData({
        id: w.contractId,
        advertiserId: w.media.id,
        number: `мой-${w.media.id}`,
        discount: '0',
        status: 'active',
      }),
    ),
  'правка клиента': (w) => updateAdvertiser({}, client(w.media)),
  'новый вход клиенту': (w) =>
    createAdvertiserUser({}, account({ advertiserId: w.media.id })),
  'пароль входа клиента': (w) =>
    updateAdvertiserUser({}, account({ id: w.media.user.id })),
  'закрыть связь': (w) =>
    closeLink({}, formData({ id: w.link.id, endDate: today })),
}

/** Снять зачёт или поступление менеджеру нельзя и у своего клиента. */
const REMOVALS: Record<string, (w: World) => Promise<FormState>> = {
  'вернуть в аванс': (w) => returnToAdvance(w.allocation.id),
  'удалить поступление': (w) => deletePayment(w.payment.id, [w.allocation.id]),
}

/** Действия, где отказ стоит у поля формы. */
const FIELDS: Record<string, (w: World) => Promise<FormState>> = {
  'новый договор': (w) =>
    createContract(
      {},
      formData({
        advertiserId: w.media.id,
        number: `новый-${w.media.id.slice(0, 8)}`,
        discount: '0',
        status: 'active',
      }),
    ),
  'новый заказ': (w) =>
    createOrder({}, orderForm(w.buyer, w.brandLead, [slot(w.spare, day(4))])),
  'новая бронь': (w) => createBooking({}, newBooking(w)),
}

const newBooking = (w: World) =>
  formData({
    date: day(5),
    time: '12:00',
    formatId: w.spare.id,
    managerId: w.brandLead.id,
    advertiserId: w.client.id,
    contractId: w.contractId,
    campaignName: 'Моя',
    comment: '',
    amount: '1000',
    status: 'received',
  })

/** Из-за факта и состояния данных отвечают иначе, но не из-за прав. */
const BUSY: Record<string, RegExp> = {
  'снять бронь': /факт публикации/,
  'внести факт': /ещё не пришло/,
  'повтор позиции': /уже добавлена/,
}

const PAYMENTS = [
  'поступление по договору',
  'поступление по брони',
  'поступление по заказу',
  'зачесть аванс в заказ',
  'зачесть аванс в бронь',
]
const BY_ROLE: Record<string, string[]> = {
  director: Object.keys({ ...ACTIONS, ...FIELDS }).filter(
    (name) => !PAYMENTS.includes(name),
  ),
  finance: [...PAYMENTS, ...Object.keys(REMOVALS)],
  editor: [
    'внести факт',
    'удалить факт',
    'внести показы баннера',
    'повтор показов баннера',
    'удалить показы баннера',
    'загрузить материал',
    'согласовать материал',
  ],
  viewer: [],
}

describe('чужой клиент', () => {
  it('менеджеру отказ в каждом действии, и ничего не меняется', async () => {
    const w = await shared()
    for (const [name, act] of Object.entries(ACTIONS)) {
      const state = await as(w.brandLead, () => changesNothing(() => act(w)))
      assert.deepEqual(state, { error: NOT_YOUR_CLIENT }, name)
    }
    for (const [name, act] of Object.entries(FIELDS)) {
      const state = await as(w.brandLead, () => changesNothing(() => act(w)))
      assert.deepEqual(
        Object.values(state.errors ?? {}),
        [NOT_YOUR_CLIENT],
        name,
      )
    }
  })

  it('снять оплату менеджеру нельзя ни у чужого клиента, ни у своего', async () => {
    const w = await shared()
    for (const act of Object.values(REMOVALS)) {
      await forbidden(w.brandLead, () => act(w))
      await forbidden(w.agencyLead, () => act(w))
      const state = await as(admin, async () => act(await shared()))
      assert.equal(state.ok, true, JSON.stringify(state))
    }
  })

  it('id без дефисов прав не добавляет', async () => {
    const w = await shared()
    // Postgres такой id понимает, поэтому запись нашлась бы.
    const bare = JSON.parse(
      JSON.stringify(w).replace(
        /\b([0-9a-f]{8})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{12})\b/g,
        '$1$2$3$4$5',
      ),
    ) as World
    for (const [name, act] of Object.entries({ ...ACTIONS, ...FIELDS })) {
      if (name === 'правка брони') continue // читает строку брони из базы
      const state = await as(w.brandLead, () => changesNothing(() => act(bare)))
      assert.ok(!state.ok, `${name}: ${JSON.stringify(state)}`)
    }
  })

  it('ответственному за договор и admin те же действия доступны', async () => {
    const check = async (
      who: 'admin' | 'agencyLead',
      act: (w: World) => Promise<FormState>,
      name: string,
    ) => {
      // Мир свой у каждого действия: одни снимают то, что нужно другим.
      const w = await shared()
      const state = await as(who === 'admin' ? admin : w.agencyLead, () =>
        act(w),
      )
      const said = `${who}, ${name}: ${JSON.stringify(state)}`
      if (BUSY[name]) assert.match(said, BUSY[name])
      else assert.equal(state.ok, true, said)
    }
    for (const [name, act] of Object.entries({ ...ACTIONS, ...FIELDS })) {
      await check('admin', act, name)
      await check('agencyLead', act, name)
    }
  })

  for (const [role, allowed] of Object.entries(BY_ROLE)) {
    it(`${role}: доступны только его действия, у любого клиента`, async () => {
      const user = await person(role as Person['role'])
      const w = await shared()
      const all = Object.entries({ ...ACTIONS, ...FIELDS, ...REMOVALS })
      // Сначала запреты: разрешённые действия удаляют файлы, а это тоже след.
      for (const [name, act] of all) {
        if (!allowed.includes(name)) await forbidden(user, () => act(w))
      }
      for (const [name, act] of all) {
        if (!allowed.includes(name)) continue
        const fresh = await shared()
        const state = await as(user, () => act(fresh))
        const said = `${name}: ${JSON.stringify(state)}`
        if (BUSY[name]) assert.match(said, BUSY[name])
        else assert.equal(state.ok, true, said)
      }
    })
  }

  it('свою бронь не перевести на чужой договор', async () => {
    const w = await shared()
    const own = await single(w.client, (await format()).id, {
      managerId: w.brandLead.id,
    })
    const { errors } = await as(w.brandLead, () =>
      changesNothing(async () =>
        updateBooking({}, bookingForm(own, { contractId: w.contractId })),
      ),
    )
    assert.deepEqual(errors, { contractId: NOT_YOUR_CLIENT })
  })

  it('клиента без ответственного меняет только admin', async () => {
    const free = await brand('brand', null)
    const manager = await person('manager')
    const pay = () =>
      addContractPayment({}, paymentForm({ contractId: free.contract.id }))
    assert.deepEqual(await as(manager, () => changesNothing(pay)), {
      error: NOT_YOUR_CLIENT,
    })
    succeeded(await as(admin, pay))
  })

  it('чужой бренд не отдать чужому агентству, своему — можно', async () => {
    const w = await shared()
    const other = await brand('brand', null)
    const form = () =>
      formData({
        agencyId: w.media.id,
        brandId: other.id,
        startDate: addDays(today, 1),
      })
    const link = () => linkBrand({}, form())
    assert.deepEqual(await as(w.brandLead, () => changesNothing(link)), {
      error: NOT_YOUR_CLIENT,
    })
    succeeded(await as(w.agencyLead, link))
    const links = await getDb()
      .select()
      .from(agencyBrands)
      .where(eq(agencyBrands.brandId, other.id))
    assert.equal(links.length, 1)
  })

  it('повтор чужой формы не называет её сумму', async () => {
    const w = await shared()
    const own = await brand('brand', w.brandLead.id)
    const pay = paymentForm({
      contractId: own.contract.id,
      requestKey: w.payment.requestKey,
    })
    const state = await as(w.brandLead, () =>
      changesNothing(() => addContractPayment({}, pay)),
    )
    assert.match(state.error ?? '', /Не удалось внести/)
    const order = orderForm(w.buyer, w.brandLead, [slot(w.spare, day(4))], {
      requestKey: w.plan.order.requestKey,
    })
    const { errors } = await as(w.brandLead, () =>
      changesNothing(() => createOrder({}, order)),
    )
    assert.deepEqual(errors, { contractId: NOT_YOUR_CLIENT })
  })
})
