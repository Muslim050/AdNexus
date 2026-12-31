import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { checkFact, conditionsAtRelease, type BookingFact } from './facts'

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
  conditionsMet: true,
  paymentCleared: true,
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

describe('checkFact: условия размещения', () => {
  it('не выполнены — расхождение, у прежнего факта итог не меняется', () => {
    assert.deepEqual(checkFact(plan, fact({ conditionsMet: false })), {
      verdict: 'mismatch',
      notes: ['Условия размещения не выполнены'],
    })
    assert.equal(
      checkFact(plan, fact({ conditionsMet: null })).verdict,
      'matched',
    )
  })

  it('прежний факт без отметки остаётся без ответа, новый — «нет»', () => {
    const old = { outcome: 'published', conditionsMet: null } as const
    assert.equal(conditionsAtRelease('published', false, old), null)
    assert.equal(conditionsAtRelease('published', true, old), true)
    assert.equal(conditionsAtRelease('published', false, null), false)
    const missed = { outcome: 'missed', conditionsMet: null } as const
    assert.equal(conditionsAtRelease('published', false, missed), false)
    assert.equal(conditionsAtRelease('missed', true, null), null)
  })
})

describe('checkFact: финансовый допуск', () => {
  it('вышла без допуска — расхождение, даже если показы не внесены', () => {
    for (const impressions of [1000, null]) {
      assert.deepEqual(
        checkFact(plan, fact({ paymentCleared: false, impressions })),
        { verdict: 'mismatch', notes: ['Вышла без финансового допуска'] },
      )
    }
  })

  it('факт старше правила и невышедшая итог не меняют', () => {
    assert.equal(
      checkFact(plan, fact({ paymentCleared: null })).verdict,
      'matched',
    )
    assert.equal(
      checkFact(plan, fact({ outcome: 'missed', paymentCleared: null }))
        .verdict,
      'missed',
    )
  })
})

it('клиенту о непроверенных показах говорим, а число не называем', () => {
  assert.deepEqual(
    checkFact(plan, fact({ impressions: null, unverified: true })),
    { verdict: 'waiting', notes: ['Показы на проверке'] },
  )
})
