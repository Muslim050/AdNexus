import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  basePrice,
  isRepeatedPrice,
  priceOn,
  requestAmount,
  suggestedAmount,
} from './pricing'

const p = (validFrom: string, price: string) => ({ validFrom, price })
const format = (
  prices: { validFrom: string; price: string }[],
  impressions = 0,
  pricePerImpression = '0.00',
) => ({ prices, impressions, pricePerImpression })

const post = format([p('2027-01-01', '11000000.00')])

describe('priceOn', () => {
  it('граница года: 31.12 цены ещё нет, 01.01 она уже действует', () => {
    assert.equal(priceOn(post.prices, '2026-12-31'), null)
    assert.equal(priceOn(post.prices, '2027-01-01'), 11_000_000)
    assert.equal(priceOn(post.prices, '2027-01-05'), 11_000_000)
  })

  it('последняя цена с началом не позже даты, порядок строк не важен', () => {
    const list = [
      p('2027-06-01', '300'),
      p('2026-01-01', '100'),
      p('2027-01-01', '200'),
    ]
    assert.equal(priceOn(list, '2025-12-31'), null)
    assert.equal(priceOn(list, '2026-12-31'), 100)
    assert.equal(priceOn(list, '2027-05-31'), 200)
    assert.equal(priceOn(list, '2027-06-01'), 300)
  })

  it('две цены с одной даты — действует внесённая позже', () => {
    const list = [p('2027-01-01', '1100000'), p('2027-01-01', '11000000')]
    assert.equal(priceOn(list, '2027-01-01'), 11_000_000)
  })

  it('пустой прайс и пустая дата — цены нет', () => {
    assert.equal(priceOn([], '2027-01-01'), null)
    assert.equal(priceOn(post.prices, ''), null)
  })
})

describe('basePrice', () => {
  it('без цены на дату считает по показам', () => {
    const f = format([p('2027-01-01', '500')], 1000, '0.30')
    assert.equal(basePrice(f, '2026-12-31'), 300)
    assert.equal(basePrice(f, '2027-01-01'), 500)
  })

  it('ни цены, ни показов — null, а не 0', () => {
    assert.equal(basePrice(format([]), '2027-01-01'), null)
    assert.equal(basePrice(format([], 1000, '0'), '2027-01-01'), null)
    assert.equal(basePrice(format([], 0, '150'), '2027-01-01'), null)
  })
})

describe('suggestedAmount', () => {
  it('скидка договора', () => {
    assert.equal(suggestedAmount(post, '10.00', '2027-01-05'), 9_900_000)
    assert.equal(suggestedAmount(post, '12.50', '2027-01-05'), 9_625_000)
    assert.equal(suggestedAmount(post, null, '2027-01-05'), 11_000_000)
    assert.equal(suggestedAmount(post, '0', '2027-01-05'), 11_000_000)
  })

  it('скидка 100% — это 0 сум, а не «цена не задана»', () => {
    assert.equal(suggestedAmount(post, '100', '2027-01-05'), 0)
  })

  it('скидка вне 0–100 не уводит сумму за границы', () => {
    assert.equal(suggestedAmount(post, '150', '2027-01-05'), 0)
    assert.equal(suggestedAmount(post, '-5', '2027-01-05'), 11_000_000)
  })

  it('округляет до тийинов', () => {
    const f = format([p('2027-01-01', '100.01')])
    assert.equal(suggestedAmount(f, '33.33', '2027-01-01'), 66.68)
  })

  it('нет цены или формата — null', () => {
    assert.equal(suggestedAmount(post, '10', '2026-12-31'), null)
    assert.equal(suggestedAmount(undefined, '10', '2027-01-05'), null)
  })
})

describe('requestAmount', () => {
  const dec = {
    formatId: 'f',
    contractId: 'c',
    date: '2026-12-31',
    amount: '0.00',
  }
  const jan = { ...dec, date: '2027-01-05', amount: '9000000.00' }
  const at = (date: string) => ({ formatId: 'f', contractId: 'c', date })

  it('новая заявка — цена на дату минус скидка', () => {
    assert.deepEqual(requestAmount(post, '10', at('2027-01-05')), {
      keep: false,
      amount: 9_900_000,
    })
    assert.deepEqual(requestAmount(post, '10', at('2026-12-31')), {
      keep: false,
      amount: null,
    })
  })

  it('слот, взятый в декабре за 0, в январе получает цену', () => {
    assert.deepEqual(requestAmount(post, '10', at('2027-01-01'), dec), {
      keep: false,
      amount: 9_900_000,
    })
  })

  it('перенос в пределах одной цены оставляет сумму площадки', () => {
    for (const date of ['2027-01-05', '2027-02-05']) {
      assert.deepEqual(requestAmount(post, '10', at(date), jan), {
        keep: true,
        amount: 9_000_000,
      })
    }
  })

  it('на новую дату цены нет — сумму не обнуляем', () => {
    assert.deepEqual(requestAmount(post, '10', at('2026-12-31'), jan), {
      keep: true,
      amount: 9_000_000,
    })
  })

  it('другой формат или договор пересчитывают всегда', () => {
    const next = { ...at('2027-01-05'), formatId: 'x' }
    assert.equal(requestAmount(post, '10', next, jan).amount, 9_900_000)
    const was = { ...jan, contractId: null }
    assert.equal(requestAmount(post, '10', at(jan.date), was).keep, false)
  })

  it('цену внесли после заявки: перенос берёт её, правка без переноса — нет', () => {
    const early = { ...jan, amount: '0.00' }
    assert.deepEqual(requestAmount(post, '10', at('2027-01-06'), early), {
      keep: false,
      amount: 9_900_000,
    })
    assert.deepEqual(requestAmount(post, '10', at('2027-01-05'), early), {
      keep: true,
      amount: null,
    })
  })

  it('скидка 100%: сохранённый 0 — это 0 сум, а не «не задана»', () => {
    const free = { ...jan, amount: '0.00' }
    assert.deepEqual(requestAmount(post, '100', at('2027-01-05'), free), {
      keep: true,
      amount: 0,
    })
  })
})

describe('isRepeatedPrice', () => {
  const list = [p('2027-01-01', '100.00'), p('2027-01-01', '200.00')]

  it('повтор — та же цена, что действует с этой даты', () => {
    assert.equal(isRepeatedPrice(list, p('2027-01-01', '200')), true)
  })

  it('возврат к прежней цене или другая дата — новая строка', () => {
    assert.equal(isRepeatedPrice(list, p('2027-01-01', '100')), false)
    assert.equal(isRepeatedPrice(list, p('2027-02-01', '200')), false)
    assert.equal(isRepeatedPrice([], p('2027-01-01', '200')), false)
  })
})
