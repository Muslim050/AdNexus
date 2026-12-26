import type { AttachedFile } from './files'
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { CalendarSlot } from '@/components/calendar/types'
import type { Clearance } from './clearance'
import {
  NOT_YOUR_CLIENT,
  bookingAccess,
  changeDenied,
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
  id: 'client',
  role: 'advertiser',
  advertiserId,
  isAgency,
})
const employee = (role: 'admin' | 'manager' | 'viewer', id = 'me'): Viewer => ({
  id,
  role,
  advertiserId: null,
  isAgency: false,
})
const staff = employee('viewer')

describe('bookingAccess', () => {
  const via = {
    advertiserId: 'cola',
    contractClientId: 'A',
    clientManagerId: null as string | null,
  }
  const own = { ...via, contractClientId: 'cola' }

  it('admin и наблюдатель видят всё, менеджер — деньги своих клиентов', () => {
    const mine = { ...via, clientManagerId: 'me' }
    for (const row of [via, mine]) {
      assert.equal(bookingAccess(row, employee('admin')), 'full')
      assert.equal(bookingAccess(row, staff), 'full')
    }
    assert.equal(bookingAccess(mine, employee('manager')), 'full')
    // Чужой клиент и клиент без ответственного.
    assert.equal(bookingAccess(mine, employee('manager', 'other')), 'noMoney')
    assert.equal(bookingAccess(via, employee('manager')), 'noMoney')
  })

  it('менеджер меняет только публикации своих клиентов', () => {
    const mine = { ...via, clientManagerId: 'me' }
    assert.equal(
      changeDenied(mine, employee('manager'), 'bookings.write'),
      null,
    )
    assert.equal(
      changeDenied(via, employee('manager'), 'bookings.write'),
      NOT_YOUR_CLIENT,
    )
    assert.equal(changeDenied(via, employee('admin'), 'bookings.write'), null)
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
    const empty = {
      advertiserId: null,
      contractClientId: null,
      clientManagerId: null,
    }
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
    clientManagerId: 'other' as string | null,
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
    fact: {
      comment: secret,
      outcome: 'published' as const,
      impressions: 777,
      screenshot: null as AttachedFile | null,
      paymentCleared: false as boolean | null,
    },
    clearance: {
      state: 'blocked' as const,
      late: 777,
      need: 777,
      prepaid: 1,
      until: null as string | null,
    },
    stat: { id: 's', version: 1, value: 777, status: 'approved' as const },
    stats: [{ source: secret }],
    payments: [{ comment: secret }],
    materials: [{ reviewComment: secret }],
    events: [{ reason: secret }],
    masked: false,
    moneyHidden: false,
    // Новое поле брони не пройдёт типы, пока его не добавят сюда.
  } satisfies Record<
    keyof CalendarSlot | 'contractClientId' | 'clientManagerId',
    unknown
  >

  const { contractClientId, clientManagerId, ...whole } = row

  it('своя бронь не меняется, чей договор — в браузер не уходит', () => {
    assert.equal(contractClientId, 'brand-1')
    assert.equal(clientManagerId, 'other')
    // Проверка показов — внутренняя: сами показы проверены, версии не видны.
    assert.deepEqual(forViewer(row, client('brand-1')), {
      ...whole,
      fact: { ...whole.fact, paymentCleared: null },
      clearance: null,
      stat: null,
      stats: [],
    })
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
        fact: { ...fact, paymentCleared: null },
        clearance: null,
        stat: null,
        stats: [],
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

  it('непроверенные показы видит только сотрудник', () => {
    const waiting = {
      ...row,
      stat: { ...row.stat, status: 'pending' as const },
    }
    assert.equal(forViewer(waiting, staff).fact?.impressions, 777)
    for (const contractClientId of ['brand-1', 'agency']) {
      const seen = forViewer(
        { ...waiting, contractClientId },
        client('brand-1'),
      )
      assert.deepEqual(seen.fact, {
        ...row.fact,
        paymentCleared: null,
        impressions: null,
        unverified: true,
      })
    }
  })

  it('допуск без сумм и причин — сотруднику, которому суммы не видны', () => {
    const editor = { ...staff, role: 'editor' as const }
    const seen = (clearance: Clearance) =>
      forViewer({ ...row, clearance }, editor).clearance
    const hidden = { late: 0, need: 0, prepaid: 0, until: null }
    assert.deepEqual(seen(row.clearance), { ...hidden, state: 'blocked' })
    // Разрешение тоже говорит о долге: для редактора это просто «есть».
    assert.deepEqual(
      seen({ ...row.clearance, state: 'permitted', until: '2027-01-01' }),
      { ...hidden, state: 'cleared' },
    )
    assert.equal(forViewer(row, editor).fact?.paymentCleared, false)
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
