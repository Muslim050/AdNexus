import assert from 'node:assert/strict'
import { it } from 'node:test'
import type { FormState } from '@/lib/forms'
import { LOST, submitOrder } from './submitOrder'

/** Отправка, на которую сервер отвечает по команде теста. */
function sending() {
  const log: string[] = []
  const page = { here: true }
  let answer!: (result: FormState) => void
  const reply = new Promise<FormState>((resolve) => (answer = resolve))
  const done = submitOrder({
    send: () => reply,
    here: async () => page.here,
    toast: {
      success: (text) => log.push(`успех: ${text}`),
      error: (text) => log.push(`ошибка: ${text}`),
    },
    open: (id) => log.push(`карточка ${id}`),
    reset: () => log.push('новая форма'),
    recheck: () => log.push('проверка мест'),
  })
  return {
    log,
    page,
    answer: async (result: FormState) => {
      answer(result)
      assert.equal(await done, result)
    },
  }
}

it('записали — открывается карточка, повтор той же отправки ведёт туда же', async () => {
  for (const message of ['Заказ оформлен', 'Заказ уже сохранён']) {
    const s = sending()
    assert.deepEqual(s.log, [])
    await s.answer({ ok: true, message, id: '7' })
    assert.deepEqual(s.log, [`успех: ${message}`, 'карточка 7'])
  }
})

it('ушли, пока сервер думал: на карточку не уводим, форма начинается заново', async () => {
  const s = sending()
  s.page.here = false
  await s.answer({ ok: true, message: 'Заказ оформлен', id: '7' })
  assert.deepEqual(s.log, ['успех: Заказ оформлен', 'новая форма'])
})

it('отказ: форма остаётся, места проверяются ещё раз', async () => {
  const s = sending()
  await s.answer({ errors: { 'slots.1.time': 'Занято' } })
  assert.deepEqual(s.log, ['проверка мест'])
})

it('ответа нет: места не проверяем — их мог занять этот же заказ', async () => {
  const s = sending()
  await s.answer({ error: LOST })
  assert.deepEqual(s.log, [])
})

it('связь оборвалась после ухода: не говорим, что заказа нет', async () => {
  const s = sending()
  s.page.here = false
  await s.answer({ error: LOST })
  assert.deepEqual(s.log, [
    'ошибка: Не удалось узнать, записан ли заказ. Проверьте список заказов.',
  ])
})

it('отказ после ухода виден уведомлением: формы на экране уже нет', async () => {
  for (const [result, text] of [
    [{ error: 'Прайс изменился' }, 'Прайс изменился'],
    [{ errors: { 'slots.1.time': 'Занято' } }, 'Занято'],
  ] as const) {
    const s = sending()
    s.page.here = false
    await s.answer(result)
    assert.deepEqual(s.log, [`ошибка: Заказ не оформлен. ${text}`])
  }
})

it('сервер отправил на вход: ушедшему говорим, что заказа нет', async () => {
  for (const [stays, seen] of [
    [true, []],
    [false, ['Заказ не оформлен: нет доступа. Войдите в кабинет заново.']],
  ] as const) {
    const log: string[] = []
    const login = new Error('NEXT_REDIRECT')
    const done = submitOrder({
      send: () => Promise.reject(login),
      here: async () => stays,
      toast: { success: () => {}, error: (text) => log.push(text) },
      open: () => {},
      reset: () => {},
      recheck: () => {},
    })
    // Переход на вход остаётся за Next.
    await assert.rejects(done, login)
    assert.deepEqual(log, seen)
  }
})

it('ответ пришёл, пока спрашиваем об уходе: ждём, что решит человек', async () => {
  for (const [stays, seen] of [
    [true, ['карточка 7']],
    [false, ['новая форма']],
  ] as const) {
    const log: string[] = []
    let decide!: (stays: boolean) => void
    const done = submitOrder({
      send: async () => ({ ok: true, id: '7' }),
      here: () => new Promise((resolve) => (decide = resolve)),
      toast: { success: () => {}, error: () => {} },
      open: (id) => log.push(`карточка ${id}`),
      reset: () => log.push('новая форма'),
      recheck: () => {},
    })
    await new Promise((resolve) => setTimeout(resolve, 5))
    assert.deepEqual(log, [])
    decide(stays)
    await done
    assert.deepEqual(log, seen)
  }
})
