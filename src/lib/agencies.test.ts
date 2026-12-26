import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  contractFits,
  contractsFor,
  linkActive,
  linkState,
  linksOverlap,
  placeable,
} from './agencies'
import { contractHint } from './contracts'

const period = (startDate: string, endDate: string | null = null) => ({
  startDate,
  endDate,
})

describe('связь агентства с брендом', () => {
  it('первый и последний день входят, соседние — нет', () => {
    const link = period('2027-01-10', '2027-01-20')
    assert.equal(linkActive(link, '2027-01-09'), false)
    assert.equal(linkActive(link, '2027-01-10'), true)
    assert.equal(linkActive(link, '2027-01-20'), true)
    assert.equal(linkActive(link, '2027-01-21'), false)
  })

  it('без конца действует и дальше', () => {
    assert.equal(linkActive(period('2027-01-10'), '2099-01-01'), true)
    assert.equal(linkActive(period('2027-01-10'), '2027-01-09'), false)
  })

  it('периоды пересекаются, если есть общий день', () => {
    const first = period('2027-01-10', '2027-01-20')
    for (const [other, common] of [
      [period('2027-01-20'), true],
      [period('2027-01-21'), false],
      [period('2027-01-01', '2027-01-10'), true],
      [period('2027-01-01', '2027-01-09'), false],
      [period('2027-01-01'), true],
    ] as const) {
      assert.equal(linksOverlap(first, other), common)
      assert.equal(linksOverlap(other, first), common)
    }
    assert.equal(linksOverlap(period('2027-01-01'), period('2027-05-01')), true)
  })

  it('договор: свой или агентства, которое ведёт именно этот бренд', () => {
    const links = [
      { agencyId: 'А', brandId: 'cola', ...period('2027-01-10', '2027-01-20') },
    ]
    const fits = (brand: string, client: string, day = '2027-01-15') =>
      contractFits(brand, { advertiserId: client }, links, day)
    assert.equal(fits('cola', 'cola'), true)
    assert.equal(fits('cola', 'А'), true)
    assert.equal(fits('cola', 'А', '2027-01-21'), false)
    assert.equal(fits('cola', 'Б'), false)
    assert.equal(fits('fanta', 'А'), false)
    // Договор бренда самому агентству не подходит.
    assert.equal(fits('А', 'cola'), false)
  })
})

it('связь ещё не началась, действует и закрыта', () => {
  const link = period('2027-01-10', '2027-01-20')
  assert.equal(linkState(link, '2027-01-09'), 'future')
  assert.equal(linkState(link, '2027-01-10'), 'active')
  assert.equal(linkState(link, '2027-01-20'), 'active')
  assert.equal(linkState(link, '2027-01-21'), 'past')
})

describe('договоры в форме', () => {
  const contract = (
    id: string,
    advertiserId: string,
    brandIds: string[] = [],
  ) => ({
    id,
    advertiserId,
    brandIds,
  })
  const all = [
    contract('агентский', 'A', ['cola']),
    contract('чужой', 'fanta'),
    contract('свой', 'cola'),
    contract('закрытый', 'B'),
  ]
  const offered = (brandId: string, keptId?: string | null) =>
    contractsFor(brandId, all, keptId).map((c) => c.id)

  it('свои, потом агентств; чужих и закрытых нет', () => {
    assert.deepEqual(offered('cola'), ['свой', 'агентский'])
    assert.deepEqual(offered('fanta'), ['чужой'])
    assert.deepEqual(offered(''), [])
  })

  it('договор правимой брони остаётся и не двоится', () => {
    assert.deepEqual(offered('cola', 'закрытый'), [
      'свой',
      'агентский',
      'закрытый',
    ])
    assert.deepEqual(offered('cola', 'свой'), ['свой', 'агентский'])
  })

  it('подпись называет агентство и недействующий договор', () => {
    const base = { agencyName: null, campaignName: 'Весна' }
    assert.equal(contractHint({ ...base, status: 'active' }), 'Весна')
    assert.equal(
      contractHint({ ...base, agencyName: 'Медиа', status: 'terminated' }),
      'через агентство Медиа · Весна · Расторгнут',
    )
  })
})

it('в форме — свои клиенты и бренды своих агентств', () => {
  const clients = [
    { id: 'мой', own: true },
    { id: 'через агентство', own: false },
    { id: 'чужой', own: false },
  ]
  const names = (contracts: { ledBrandIds: string[] }[]) =>
    placeable(clients, contracts).map((c) => c.id)
  assert.deepEqual(names([]), ['мой'])
  assert.deepEqual(names([{ ledBrandIds: ['через агентство', 'мой'] }]), [
    'мой',
    'через агентство',
  ])
})
