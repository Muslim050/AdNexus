import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { CalendarSlot } from '@/components/calendar/types'
import {
  bookingAccess,
  forViewer,
  visibleEvents,
  type Viewer,
} from './visibility'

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

const client = (advertiserId: string | null, isAgency = false): Viewer => ({
  role: 'advertiser',
  advertiserId,
  isAgency,
})
const staff: Viewer = { role: 'viewer', advertiserId: null, isAgency: false }

describe('bookingAccess', () => {
  const via = { advertiserId: 'cola', contractClientId: 'A' }
  const own = { advertiserId: 'cola', contractClientId: 'cola' }

  it('сотрудник видит всё', () => {
    assert.equal(bookingAccess(via, staff), 'full')
  })

  it('бренд: свой договор — всё, договор агентства — без денег', () => {
    assert.equal(bookingAccess(own, client('cola')), 'full')
    assert.equal(
      bookingAccess({ ...own, contractClientId: null }, client('cola')),
      'full',
    )
    assert.equal(bookingAccess(via, client('cola')), 'noMoney')
    assert.equal(bookingAccess(via, client('fanta')), 'none')
  })

  it('агентство: только свои договоры, даже у бренда, который ведёт', () => {
    assert.equal(bookingAccess(via, client('A', true)), 'full')
    assert.equal(bookingAccess(via, client('B', true)), 'none')
    assert.equal(bookingAccess(own, client('A', true)), 'none')
  })

  it('учётка без бренда не видит ничего, даже бронь без бренда', () => {
    const empty = { advertiserId: null, contractClientId: null }
    assert.equal(bookingAccess(empty, client(null)), 'none')
    assert.equal(bookingAccess(empty, client(null, true)), 'none')
    assert.equal(bookingAccess(empty, client('A', true)), 'none')
  })
})

describe('forViewer', () => {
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
    contractClientId: 'brand-1' as string | null,
    advertiserName: secret,
    advertiserLogo: { name: secret },
    advertiserColor: secret,
    campaignName: secret,
    comment: secret,
    createdBy: secret,
    managerId: secret,
    managerName: secret,
    contractId: secret,
    agencyName: secret,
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
    moneyHidden: false,
    // Новое поле брони не пройдёт типы, пока его не добавят сюда.
  } satisfies Record<keyof CalendarSlot | 'contractClientId', unknown>

  const { contractClientId, ...whole } = row

  it('своя бронь не меняется, чей договор — в браузер не уходит', () => {
    assert.equal(contractClientId, 'brand-1')
    assert.deepEqual(forViewer(row, client('brand-1')), whole)
    assert.deepEqual(forViewer(row, staff), whole)
  })

  it('через агентство бренд видит публикацию без денег и договора', () => {
    const {
      advertiserId,
      advertiserName,
      campaignName,
      status,
      planImpressions,
      file,
      fact,
      materials,
      events,
      createdBy,
      managerId,
      managerName,
      advertiserLogo,
      advertiserColor,
    } = whole
    assert.deepEqual(
      forViewer({ ...row, contractClientId: 'agency' }, client('brand-1')),
      {
        ...slot,
        advertiserId,
        advertiserName,
        campaignName,
        status,
        planImpressions,
        file,
        fact,
        materials,
        events,
        createdBy,
        managerId,
        managerName,
        advertiserLogo,
        advertiserColor,
        masked: false,
        moneyHidden: true,
        payments: [],
        amount: '0',
        paid: '0',
        advance: '0',
        comment: '',
        contractId: null,
        agencyName: null,
        contractNumber: null,
        contractDiscount: null,
        contractStart: null,
        contractEnd: null,
        contractFile: null,
        orderId: null,
        orderNumber: null,
        orderItemId: null,
        orderItemName: null,
        inPackage: false,
      },
    )
  })

  it('в чужой остаются только слот и формат', () => {
    for (const [r, viewer] of [
      [row, client('brand-2')],
      [row, client('brand-2', true)],
      [row, client(null)],
      // Бронь без бренда не становится «своей» для учётки без бренда.
      [{ ...row, advertiserId: null }, client(null)],
    ] as const) {
      const masked = forViewer(r, viewer)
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
