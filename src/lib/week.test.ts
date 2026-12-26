import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { addMonths, monthTitle, monthWeeks } from './week'

describe('месяц календаря', () => {
  it('недели покрывают месяц целиком и без лишних строк', () => {
    // Февраль 2027 начинается в понедельник: ровно четыре недели.
    const february = monthWeeks('2027-02-14')
    assert.equal(february.length, 4)
    assert.deepEqual(
      [february[0][0], february[3][6]],
      ['2027-02-01', '2027-02-28'],
    )
    // Август 2027 — с воскресенья: шесть.
    const august = monthWeeks('2027-08-31')
    assert.equal(august.length, 6)
    assert.deepEqual([august[0][0], august[5][6]], ['2027-07-26', '2027-09-05'])
  })

  it('сдвиг держится конца месяца и переходит через год', () => {
    assert.equal(addMonths('2027-01-31', 1), '2027-02-28')
    assert.equal(addMonths('2028-01-31', 1), '2028-02-29')
    assert.equal(addMonths('2026-12-25', 1), '2027-01-25')
    assert.equal(addMonths('2027-01-01', -1), '2026-12-01')
    assert.equal(addMonths('2027-03-31', -1), '2027-02-28')
  })

  it('заголовок — месяц и год', () =>
    assert.equal(monthTitle('2027-01-05'), 'Январь 2027'))
})
