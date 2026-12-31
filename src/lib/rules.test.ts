import assert from 'node:assert/strict'
import { it } from 'node:test'
import { bookingRule, bookingWindow } from './deadline'
import { uploadDenied } from './materials'
import { STAFF, can } from './roles'
import { RULES } from './rules'

const slot = { date: '2027-01-10', time: '18:00' }
const at = (time: string) => new Date(`2027-01-10T${time}:00+05:00`)
const rule = (label: string) => RULES.find((r) => r.label === label)!

it('дедлайн в тексте — тот, по которому закрывается бронь', () => {
  const minutes = parseInt(rule('Стандартный дедлайн').value)
  const closes = at('18:00').getTime() - minutes * 60_000
  assert.equal(bookingWindow(slot, new Date(closes - 1)), 'open')
  assert.equal(bookingWindow(slot, new Date(closes)), 'late')
})

it('срочная бронь: сотруднику с причиной, рекламодателю нельзя', () => {
  const late = { slot, previous: null, now: at('17:00') }
  assert.ok(bookingRule({ ...late, staff: true }).needsReason)
  assert.ok(!bookingRule({ ...late, staff: true }).blocked)
  assert.ok(bookingRule({ ...late, staff: false }).blocked)
  assert.equal(
    rule('Срочная бронь').value.split(', ').length,
    STAFF.filter((role) => can({ role }, 'bookings.write')).length,
  )
})

it('материал после дедлайна: пока не вышло, рекламодателю — до времени выхода', () => {
  const denied = (
    role: 'admin' | 'advertiser',
    time: string,
    outcome: 'published' | null = null,
  ) =>
    uploadDenied(
      { id: 'u', role, advertiserId: 'a', isAgency: false },
      {
        advertiserId: 'a',
        contractClientId: 'a',
        clientManagerId: null,
        ...slot,
        outcome,
      },
      at(time),
    )
  assert.equal(denied('admin', '19:00'), null)
  assert.ok(denied('admin', '19:00', 'published'))
  assert.equal(denied('advertiser', '17:59'), null)
  assert.ok(denied('advertiser', '18:00'))
})
