import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  deleteBooking,
  setBookingStatus,
  updateBooking,
} from '@/app/actions/bookings'
import {
  as,
  bookingForm,
  bookingRow,
  brand,
  changesNothing,
  day,
  during,
  file,
  forbidden,
  format,
  orderRows,
  pay,
  payIn,
  person,
  placed,
  publish,
  publishIn,
  single,
  slot,
  succeeded,
  setupStand,
} from './db/stand'
import { deleted } from './stubs/blob'

let manager: Awaited<ReturnType<typeof person>>
let client: Awaited<ReturnType<typeof brand>>
setupStand(async () => {
  manager = await person('manager')
  client = await brand()
})

/** Заказ из одной публикации. */
async function ordered() {
  const post = await format()
  const plan = await placed(client, manager, [slot(post, day(0))])
  return { plan, booking: plan.slots[0] }
}

const update = (fd: FormData) => as(manager, () => updateBooking({}, fd))
const remove = (id: string) => as(manager, () => deleteBooking(id))
const REASON = { reason: 'Просьба клиента' }

describe('публикация заказа', () => {
  it('отдельно не снимается', async () => {
    const { booking } = await ordered()
    const { error } = await changesNothing(() => remove(booking.id))
    assert.match(error ?? '', /снимите позицию целиком/)
  })

  it('публикация стала частью заказа, пока её снимали, — остаётся', async () => {
    const { plan } = await ordered()
    const booking = await single(client, (await format()).id)
    const { error } = await during(
      (tx) =>
        tx.query('update bookings set order_item_id = $1 where id = $2', [
          plan.items[0].id,
          booking.id,
        ]),
      () => remove(booking.id),
    )
    assert.ok(error)
    assert.ok(await bookingRow(booking.id))
  })

  it('формат, клиент, договор, кампания и сумма не меняются', async () => {
    const { booking } = await ordered()
    const [other, stranger] = [await format(), await brand()]
    for (const [field, value] of Object.entries({
      formatId: other.id,
      advertiserId: stranger.id,
      contractId: stranger.contract.id,
      campaignName: 'Другая',
      amount: '1',
    })) {
      const { errors } = await changesNothing(() =>
        update(bookingForm(booking, { [field]: value })),
      )
      assert.deepEqual(Object.keys(errors ?? {}), [field])
    }
  })

  it('поля условий форма не прислала — остаются прежними', async () => {
    const { booking } = await ordered()
    const fd = bookingForm(booking, { comment: 'Уточнили' })
    for (const key of [
      'formatId',
      'advertiserId',
      'contractId',
      'campaignName',
      'amount',
    ]) {
      fd.delete(key)
    }
    succeeded(await update(fd))
    const now = await bookingRow(booking.id)
    assert.deepEqual(
      { ...now, updatedAt: null },
      { ...booking, comment: 'Уточнили', updatedAt: null },
    )
  })

  it('«Отправлен» не ставится ни формой, ни сменой статуса', async () => {
    const { booking } = await ordered()
    const [form, status] = await changesNothing(async () => [
      await update(bookingForm(booking, { status: 'sent' })),
      await as(manager, () => setBookingStatus(booking.id, 'sent')),
    ])
    assert.deepEqual(Object.keys(form.errors ?? {}), ['status'])
    assert.match(status.error ?? '', /вернуть её в «Отправлен» нельзя/)
    succeeded(await as(manager, () => setBookingStatus(booking.id, 'active')))
    assert.equal((await bookingRow(booking.id)).status, 'active')
  })

  it('переносится с причиной, сумма прежняя', async () => {
    const { plan, booking } = await ordered()
    const moved = { date: day(9), time: '15:00' }
    const refused = await changesNothing(() =>
      update(bookingForm(booking, moved)),
    )
    assert.deepEqual(Object.keys(refused.errors ?? {}), ['reason'])
    succeeded(await update(bookingForm(booking, { ...moved, ...REASON })))
    const [now] = (await orderRows(plan.id)).slots
    assert.deepEqual(
      [now.date, now.time, now.amount, now.orderItemId],
      [day(9), '15:00', booking.amount, booking.orderItemId],
    )
  })

  it('бронь вошла в заказ, пока форма открыта, — условия не меняются', async () => {
    const { plan } = await ordered()
    const booking = await single(client, (await format()).id, {
      managerId: manager.id,
    })
    const { error } = await during(
      (tx) =>
        tx.query('update bookings set order_item_id = $1 where id = $2', [
          plan.items[0].id,
          booking.id,
        ]),
      () => update(bookingForm(booking, { amount: '1' })),
    )
    assert.match(error ?? '', /успели принять, изменить или снять/)
    assert.equal((await bookingRow(booking.id)).amount, booking.amount)
  })
})

describe('одиночная бронь', () => {
  it('без выплат и факта снимается вместе с файлом', async () => {
    const video = file()
    const booking = await single(client, (await format()).id, { file: video })
    succeeded(await remove(booking.id))
    assert.equal(await bookingRow(booking.id), undefined)
    assert.deepEqual(deleted, [video.pathname])
  })

  for (const [what, write] of [
    ['выплата', pay],
    ['факт', publish],
  ] as const) {
    it(`${what} — не снимается`, async () => {
      const booking = await single(client, (await format()).id)
      await write(booking.id)
      const { error } = await changesNothing(() => remove(booking.id))
      assert.match(error ?? '', /есть факт публикации|Оплата брони изменилась/)
    })
  }

  for (const [what, write] of [
    ['выплата', payIn],
    ['факт', publishIn],
  ] as const) {
    it(`${what} в открытой транзакции не теряется`, async () => {
      const booking = await single(client, (await format()).id)
      const { error } = await during(
        (tx) => write(tx, booking.id),
        () => remove(booking.id),
      )
      assert.match(error ?? '', /есть факт публикации|Оплата брони изменилась/)
      assert.ok(await bookingRow(booking.id))
    })
  }

  it('бронь сняли, пока её снимали здесь, — так и отвечает', async () => {
    const booking = await single(client, (await format()).id)
    const { error } = await during(
      (tx) => tx.query('delete from bookings where id = $1', [booking.id]),
      () => remove(booking.id),
    )
    assert.match(error ?? '', /Бронь не найдена/)
  })

  it('занятый слот: бронь остаётся на прежнем месте', async () => {
    const post = await format()
    const values = { managerId: manager.id }
    const booking = await single(client, post.id, values)
    await single(client, post.id, { ...values, time: '15:00' })
    const { errors } = await changesNothing(() =>
      update(bookingForm(booking, { time: '15:00', ...REASON })),
    )
    assert.match(errors?.time ?? '', /Слот занят/)
  })

  it('канал формата сменили в момент правки — в брони уже новый', async () => {
    const post = await format({ channel: 'Правка: старый' })
    const booking = await single(client, post.id, {
      managerId: manager.id,
      channel: 'Правка: старый',
    })
    succeeded(
      await during(
        (tx) =>
          tx.query(
            `update placement_formats set channel = 'Правка: новый' where id = $1`,
            [post.id],
          ),
        () => update(bookingForm(booking, { comment: 'Правка' })),
      ),
    )
    assert.equal((await bookingRow(booking.id)).channel, 'Правка: новый')
  })
})

describe('кто меняет брони', () => {
  it('viewer — никакую', async () => {
    const viewer = await person('viewer')
    const booking = await single(client, (await format()).id, {
      managerId: manager.id,
    })
    const fd = bookingForm(booking, { comment: 'Правка' })
    await forbidden(viewer, () => updateBooking({}, fd))
    await forbidden(viewer, () => setBookingStatus(booking.id, 'active'))
    await forbidden(viewer, () => deleteBooking(booking.id))
  })

  it('рекламодатель статус не меняет', async () => {
    const booking = await single(client, (await format()).id, {
      status: 'sent',
    })
    await forbidden(client.user, () => setBookingStatus(booking.id, 'active'))
  })

  /** Правка и снятие рекламодателем: обе ничего не меняют. */
  const refusedTo = (
    user: typeof manager,
    booking: Awaited<ReturnType<typeof single>>,
  ) =>
    changesNothing(async () => {
      const fd = bookingForm(booking, { comment: 'Правка' })
      const states = [
        await as(user, () => updateBooking({}, fd)),
        await as(user, () => deleteBooking(booking.id)),
      ]
      for (const { error } of states) assert.ok(error, JSON.stringify(states))
    })

  it('рекламодатель — не публикацию заказа и не чужую заявку', async () => {
    const { booking } = await ordered()
    await refusedTo(client.user, booking)
    const stranger = await brand()
    const request = await single(client, (await format()).id, {
      status: 'sent',
    })
    await refusedTo(stranger.user, request)
  })

  it('рекламодатель — не публикацию заказа, даже если она «Отправлен»', async () => {
    const { plan } = await ordered()
    const booking = await single(client, (await format()).id, {
      status: 'sent',
      orderItemId: plan.items[0].id,
    })
    await refusedTo(client.user, booking)
  })

  it('заявку приняли, пока рекламодатель её снимал, — остаётся', async () => {
    const booking = await single(client, (await format()).id, {
      status: 'sent',
    })
    const { error } = await during(
      (tx) =>
        tx.query(`update bookings set status = 'received' where id = $1`, [
          booking.id,
        ]),
      () => as(client.user, () => deleteBooking(booking.id)),
    )
    assert.match(error ?? '', /в работу/)
    assert.ok(await bookingRow(booking.id))
  })

  it('заявку с выплатой рекламодатель не снимает', async () => {
    const booking = await single(client, (await format()).id, {
      status: 'sent',
    })
    await pay(booking.id)
    const { error } = await changesNothing(() =>
      as(client.user, () => deleteBooking(booking.id)),
    )
    assert.match(error ?? '', /уже есть оплата/)
  })

  it('рекламодатель снимает свою заявку', async () => {
    const booking = await single(client, (await format()).id, {
      status: 'sent',
    })
    succeeded(await as(client.user, () => deleteBooking(booking.id)))
    assert.equal(await bookingRow(booking.id), undefined)
  })
})
