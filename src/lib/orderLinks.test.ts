import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { AdvertiserKind, AdvertiserStatus } from './advertisers'
import { mainContract, orderClients, orderHref, pickHref } from './orderLinks'
import { MAX_PUBLICATIONS, type OrderFormat } from './orders'

describe('договор клиента в списке', () => {
  const c = (id: string, status: string) => ({ id, status })

  it('действующий важнее нового, среди равных — первый', () => {
    assert.equal(mainContract([]), undefined)
    assert.equal(mainContract([c('a', 'terminated')])?.id, 'a')
    const list = [c('новый', 'completed'), c('b', 'active'), c('c', 'active')]
    assert.equal(mainContract(list)?.id, 'b')
    assert.equal(
      mainContract([c('a', 'completed'), c('b', 'terminated')])?.id,
      'a',
    )
  })
})

describe('кому кнопка «Заказ»', () => {
  const client = (
    id: string,
    kind: AdvertiserKind = 'brand',
    status: AdvertiserStatus = 'active',
  ) => ({ id, kind, status })
  const contract = (advertiserId: string, brandIds: string[] = []) => ({
    id: `договор ${advertiserId}`,
    advertiserId,
    brandIds,
  })

  it('бренду — со своим договором или через агентство', () => {
    const targets = orderClients(
      [
        client('свой'),
        client('ведомый'),
        client('без договора'),
        client('отключён', 'brand', 'paused'),
        client('агентство', 'agency'),
      ],
      [
        contract('свой'),
        contract('отключён'),
        contract('агентство', ['ведомый']),
      ],
    )
    assert.deepEqual(targets, {
      свой: 'свой',
      ведомый: 'ведомый',
      агентство: 'ведомый',
    })
  })

  it('агентству с несколькими брендами — оно само, без брендов — никому', () => {
    const agencies = [client('два', 'agency'), client('ноль', 'agency')]
    const brands = [client('a'), client('b'), client('c', 'brand', 'paused')]
    const targets = orderClients(
      [...agencies, ...brands],
      [contract('два', ['a', 'b']), contract('ноль', ['c'])],
    )
    assert.deepEqual(targets, { a: 'a', b: 'b', два: 'два' })
  })
})

describe('«Выбрать» в каталоге', () => {
  const format = (more: Partial<OrderFormat> = {}): OrderFormat => ({
    id: 'f',
    name: 'Пост',
    category: '',
    unit: '',
    color: '',
    channel: null,
    kind: 'slot',
    banner: null,
    slotsPerUnit: 1,
    minQuantity: 1,
    packageOnly: false,
    isActive: true,
    impressions: 0,
    pricePerImpression: '0',
    prices: [],
    ...more,
  })
  const pick = (more?: Partial<OrderFormat>) =>
    pickHref({ kind: 'format', format: format(more) })
  const pack = (isActive: boolean, ...items: OrderFormat[]) =>
    pickHref({
      kind: 'package',
      pkg: {
        id: 'p',
        name: 'Старт',
        isActive,
        prices: [],
        items: items.map((f) => ({ format: f, quantity: 1, note: '' })),
      },
    })

  it('ведёт на новый заказ с продуктом', () => {
    const product = (href: string | null) =>
      new URL(href!, 'https://x').searchParams.get('product')
    assert.equal(product(pick()), 'format:f')
    assert.equal(product(pick({ kind: 'service' })), 'format:f')
    assert.equal(
      product(pick({ kind: 'service', minQuantity: 300 })),
      'format:f',
    )
    assert.equal(
      product(pack(true, format({ packageOnly: true }))),
      'package:p',
    )
    assert.equal(orderHref({ client: 'a&b' }), '/orders/new?client=a%26b')
  })

  it('кнопки нет у того, что форма не примет', () => {
    assert.equal(pick({ isActive: false }), null)
    assert.equal(pick({ packageOnly: true }), null)
    assert.equal(pick({ slotsPerUnit: MAX_PUBLICATIONS + 1 }), null)
    assert.equal(pack(false, format()), null)
    assert.equal(pack(true), null)
    assert.equal(pack(true, format(), format({ isActive: false })), null)
  })
})
