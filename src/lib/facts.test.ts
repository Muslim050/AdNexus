import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { checkFact, type BookingFact } from './facts'

const plan = { date: '2027-01-05', time: '18:00' }
const fact = (over: Partial<BookingFact> = {}): BookingFact => ({
  outcome: 'published',
  publishedAt: new Date('2027-01-05T18:05:00+05:00'),
  link: '',
  impressions: 1000,
  planImpressions: 1000,
  screenshot: null,
  comment: '',
  createdBy: 'Тест',
  materialApproved: true,
  ...over,
})

describe('checkFact: согласование материала', () => {
  it('согласован — стыковалась', () => {
    assert.equal(checkFact(plan, fact()).verdict, 'matched')
  })

  it('не согласован — расхождение с причиной', () => {
    assert.deepEqual(checkFact(plan, fact({ materialApproved: false })), {
      verdict: 'mismatch',
      notes: ['Вышло без согласованного материала'],
    })
  })

  it('не согласован и показы не внесены — всё равно расхождение', () => {
    const result = checkFact(
      plan,
      fact({ materialApproved: false, impressions: null }),
    )
    assert.equal(result.verdict, 'mismatch')
  })

  it('старый факт без оценки итог не меняет', () => {
    assert.equal(
      checkFact(plan, fact({ materialApproved: null })).verdict,
      'matched',
    )
  })

  it('невышедшую согласование не касается', () => {
    const missed = fact({ outcome: 'missed', materialApproved: null })
    assert.equal(checkFact(plan, missed).verdict, 'missed')
  })
})

it('клиенту о непроверенных показах говорим, а число не называем', () => {
  assert.deepEqual(
    checkFact(plan, fact({ impressions: null, unverified: true })),
    { verdict: 'waiting', notes: ['Показы на проверке'] },
  )
})
