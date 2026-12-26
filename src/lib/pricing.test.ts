import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  basePrice,
  isRepeatedPrice,
  packageValue,
  priceOn,
  priceOutlook,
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

describe('packageValue', () => {
  const day = '2027-01-01'
  const pkg = [p(day, '20400000')]
  const item = (
    name: string,
    price: string | null,
    quantity = 1,
    from = day,
  ) => ({ name, quantity, format: format(price ? [p(from, price)] : []) })

  it('цена на дату, сумма позиций с количеством и выгода', () => {
    const items = [item('Статья', '12000000'), item('Баннер', '30000', 300)]
    assert.deepEqual(packageValue(pkg, items, day), {
      price: 20_400_000,
      separately: 21_000_000,
      missing: [],
      benefit: 600_000,
    })
  })

  it('граница года: 31.12 нет ни цены пакета, ни цен позиций', () => {
    const value = packageValue(pkg, [item('Статья', '12000000')], '2026-12-31')
    assert.deepEqual(value, {
      price: null,
      separately: 0,
      missing: ['Статья'],
      benefit: null,
    })
  })

  it('позиция без цены: сумма неполная, выгоды нет, позиция названа', () => {
    const value = packageValue(
      pkg,
      [item('Статья', '30000000'), item('Анонс', null)],
      day,
    )
    assert.equal(value.separately, 30_000_000)
    assert.deepEqual(value.missing, ['Анонс'])
    assert.equal(value.benefit, null)
  })

  it('две строки одного формата без цены названы один раз', () => {
    const value = packageValue(
      pkg,
      [item('Баннер', null, 90), item('Баннер', null, 10)],
      day,
    )
    assert.deepEqual(value.missing, ['Баннер'])
  })

  it('цена позиции начинается позже — на дату её ещё нет', () => {
    const value = packageValue(
      pkg,
      [item('Статья', '12000000', 1, '2027-02-01')],
      day,
    )
    assert.deepEqual(value.missing, ['Статья'])
  })

  it('пакет дороже позиций — выгода отрицательная, а не скрытая', () => {
    const value = packageValue(pkg, [item('Статья', '12000000')], day)
    assert.equal(value.benefit, -8_400_000)
  })

  it('у пакета нет цены или состава — выгоды нет', () => {
    const items = [item('Статья', '12000000')]
    assert.equal(packageValue([], items, day).benefit, null)
    assert.equal(packageValue([], items, day).separately, 12_000_000)
    assert.equal(packageValue(pkg, [], day).benefit, null)
  })

  it('позиция без прайса считается по показам, как в брони', () => {
    const byViews = { ...item('Пост', null), format: format([], 1000, '0.10') }
    assert.equal(packageValue(pkg, [byViews], day).separately, 100)
  })

  it('дробные цены не дают хвоста', () => {
    const value = packageValue(
      [p(day, '0.10')],
      [item('А', '0.10'), item('Б', '0.20')],
      day,
    )
    assert.equal(value.separately, 0.3)
    assert.equal(value.benefit, 0.2)
  })
})

describe('priceOutlook', () => {
  const list = [
    p('2027-06-01', '300'),
    p('2027-01-01', '100'),
    p('2027-01-01', '200'),
  ]

  it('прайс ещё не начался — сравниваем на его первый день', () => {
    assert.deepEqual(priceOutlook(list, '2026-12-31'), {
      now: null,
      next: { price: 200, validFrom: '2027-01-01' },
      date: '2027-01-01',
    })
  })

  it('с первого дня — на сегодня, следующая цена отдельно', () => {
    assert.deepEqual(priceOutlook(list, '2027-01-01'), {
      now: 200,
      next: { price: 300, validFrom: '2027-06-01' },
      date: '2027-01-01',
    })
  })

  it('последняя цена и пустой прайс — следующей нет', () => {
    assert.equal(priceOutlook(list, '2027-06-01').next, null)
    assert.deepEqual(priceOutlook([], '2027-01-01'), {
      now: null,
      next: null,
      date: '2027-01-01',
    })
  })
})
