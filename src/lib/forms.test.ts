import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { newPriceField } from './forms'

const read = (price: string, validFrom: string) => {
  const fd = new FormData()
  fd.set('price', price)
  fd.set('validFrom', validFrom)
  const errors: Record<string, string> = {}
  return { row: newPriceField(fd, errors), errors: Object.keys(errors) }
}

describe('newPriceField', () => {
  it('цена с датой — строка прайса', () => {
    assert.deepEqual(read('20 400 000,5', '2027-01-01'), {
      row: { price: '20400000.50', validFrom: '2027-01-01' },
      errors: [],
    })
  })

  it('оба поля пусты — прайс не меняется, ошибки нет', () => {
    assert.deepEqual(read('', ''), { row: null, errors: [] })
  })

  it('цена без даты и дата без цены — ошибка, а не молчаливый пропуск', () => {
    assert.deepEqual(read('100', ''), { row: null, errors: ['validFrom'] })
    assert.deepEqual(read('', '2027-01-01'), { row: null, errors: ['price'] })
  })

  it('ноль, минус и не число — ошибка цены', () => {
    for (const price of ['0', '0,001', '-5', 'абв']) {
      assert.deepEqual(
        read(price, '2027-01-01'),
        { row: null, errors: ['price'] },
        price,
      )
    }
  })

  it('неверная дата — ошибка даты', () => {
    assert.deepEqual(read('100', '01.01.2027').errors, ['validFrom'])
  })
})
