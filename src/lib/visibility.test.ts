import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { CalendarSlot } from '@/components/calendar/types'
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
  // Занятый слот: когда и какой формат. Остальное — чужие сведения.
  const slot = {
    id: 'b1',
    date: '2027-01-05',
    time: '18:00',
    formatId: 'f1',
    formatName: 'Сторис',
    color: '#0E7745',
  }
  const row = {
    ...slot,
    advertiserId: 'brand-1' as string | null,
    advertiserName: secret,
    advertiserLogo: { name: secret },
    advertiserColor: secret,
    campaignName: secret,
    comment: secret,
    createdBy: secret,
    managerId: secret,
    managerName: secret,
    contractId: secret,
    contractNumber: secret,
    contractDiscount: '777',
    contractStart: secret,
    contractEnd: secret,
    contractFile: { name: secret },
    orderId: secret,
    orderNumber: 777,
    orderItemId: secret,
    orderItemName: secret,
    inPackage: true,
    status: 'sent',
    amount: '777',
    paid: '777',
    advance: '777',
    planImpressions: 777,
    file: { name: secret },
    fact: { comment: secret },
    payments: [{ comment: secret }],
    materials: [{ reviewComment: secret }],
    events: [{ reason: secret }],
    masked: false,
    // Новое поле брони не пройдёт типы, пока его не добавят сюда.
  } satisfies Record<keyof CalendarSlot, unknown>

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
      assert.equal(masked.status, 'active')
      assert.equal(masked.masked, true)
      assert.equal(masked.inPackage, false)
      const kept = Object.fromEntries(
        Object.keys(slot).map((k) => [k, masked[k as keyof typeof slot]]),
      )
      assert.deepEqual(kept, slot)
    }
  })
})
