import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { maskForeign, visibleEvents } from './visibility'

const events = [
  { id: 'm', kind: 'moved' as const, late: true, reason: 'секрет' },
  { id: 'l', kind: 'late' as const, late: true, reason: 'секрет' },
]

describe('visibleEvents', () => {
  it('сотрудник видит всё', () => {
    assert.deepEqual(visibleEvents(events, true), events)
  })

  it('рекламодатель — только переносы, без причин и отметки о дедлайне', () => {
    assert.deepEqual(visibleEvents(events, false), [
      { id: 'm', kind: 'moved', late: false, reason: '' },
    ])
  })
})

describe('maskForeign', () => {
  const secret = 'секрет'
  const row = {
    id: 'b1',
    date: '2027-01-05',
    time: '18:00',
    formatName: 'Сторис',
    advertiserId: 'brand-1' as string | null,
    advertiserName: secret,
    campaignName: secret,
    comment: secret,
    createdBy: secret,
    managerName: secret,
    contractNumber: secret,
    amount: '777',
    paid: '777',
    file: { name: secret },
    contractFile: { name: secret },
    fact: { comment: secret },
    payments: [{ comment: secret }],
    materials: [{ reviewComment: secret }],
    events: [{ reason: secret }],
  }

  it('своя бронь не меняется', () => {
    assert.equal(maskForeign(row, 'brand-1'), row)
  })

  it('в чужой остаются только слот и формат', () => {
    for (const [r, viewer] of [
      [row, 'brand-2'],
      [row, null],
      // Бронь без бренда не становится «своей» для учётки без бренда.
      [{ ...row, advertiserId: null }, null],
    ] as const) {
      const masked = maskForeign(r, viewer)
      const json = JSON.stringify(masked)
      assert.ok(!json.includes(secret) && !json.includes('777'), json)
      assert.ok(!json.includes('brand-1'))
      assert.equal(masked.formatName, 'Сторис')
      assert.equal(masked.time, '18:00')
    }
  })
})
