import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { bookingRule, bookingWindow, deadlineAt } from './deadline'

const slot = { date: '2027-01-05', time: '18:00' }
/** Момент по Ташкенту. */
const at = (time: string, date = '2027-01-05') =>
  new Date(`${date}T${time}+05:00`)

describe('bookingWindow', () => {
  const cases: [string, Date, string][] = [
    ['181 минута', at('14:59:00'), 'open'],
    ['секунда до дедлайна', at('14:59:59'), 'open'],
    ['ровно дедлайн', at('15:00:00'), 'late'],
    ['179 минут', at('15:01:00'), 'late'],
    ['секунда до выхода', at('17:59:59'), 'late'],
    ['ровно время выхода', at('18:00:00'), 'past'],
    ['после выхода', at('18:00:01'), 'past'],
  ]
  for (const [name, now, expected] of cases) {
    it(name, () => assert.equal(bookingWindow(slot, now), expected))
  }

  it('дедлайн ночного слота — накануне', () => {
    const night = { date: '2027-01-06', time: '01:00' }
    assert.equal(
      deadlineAt(night).getTime(),
      at('22:00:00', '2027-01-05').getTime(),
    )
    assert.equal(bookingWindow(night, at('21:59:59')), 'open')
    assert.equal(bookingWindow(night, at('22:00:00')), 'late')
  })
})

describe('bookingRule', () => {
  const early = at('10:00:00')
  const late = at('16:00:00')

  it('заранее причина не нужна никому', () => {
    for (const staff of [true, false]) {
      const rule = bookingRule({ slot, previous: null, staff, now: early })
      assert.equal(rule.needsReason, false)
      assert.equal(rule.blocked, false)
    }
  })

  it('после дедлайна и задним числом сотруднику нужна причина', () => {
    for (const now of [late, at('19:00:00')]) {
      const rule = bookingRule({ slot, previous: null, staff: true, now })
      assert.equal(rule.needsReason, true)
      assert.equal(rule.blocked, false)
    }
  })

  it('после дедлайна и задним числом рекламодатель не бронирует', () => {
    for (const now of [late, at('19:00:00')]) {
      const rule = bookingRule({ slot, previous: null, staff: false, now })
      assert.equal(rule.blocked, true)
    }
  })

  it('смена формата после дедлайна для рекламодателя — новая бронь', () => {
    const swap = (staff: boolean, now: Date) =>
      bookingRule({ slot, previous: slot, formatChanged: true, staff, now })
    assert.equal(swap(false, late).blocked, true)
    assert.equal(swap(false, early).blocked, false)
    // Сотрудник исправляет формат свободно: время брони не меняется.
    assert.deepEqual(
      [swap(true, late).needsReason, swap(true, late).blocked],
      [false, false],
    )
  })

  it('правка без сдвига времени не проверяется даже после выхода', () => {
    for (const staff of [true, false]) {
      const rule = bookingRule({
        slot,
        previous: slot,
        staff,
        now: at('19:00:00'),
      })
      assert.deepEqual(
        [rule.moved, rule.needsReason, rule.blocked],
        [false, false, false],
      )
    }
  })

  it('перенос: сотруднику нужна причина и заранее, рекламодателю — нет', () => {
    for (const previous of [
      { ...slot, time: '17:30' },
      { ...slot, date: '2027-01-04' },
    ]) {
      const staff = bookingRule({ slot, previous, staff: true, now: early })
      assert.deepEqual([staff.moved, staff.needsReason], [true, true])
      const own = bookingRule({ slot, previous, staff: false, now: early })
      assert.deepEqual([own.needsReason, own.blocked], [false, false])
    }
  })
})
