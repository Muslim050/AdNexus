import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { contractFits, linkActive, linksOverlap } from './agencies'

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
