import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { AttachedFile } from './files'
import {
  clientFact,
  reportable,
  statState,
  type StatMark,
  type StatStatus,
} from './stats'

const fact = (impressions: number | null) => ({
  outcome: 'published' as const,
  impressions,
  screenshot: { pathname: 'facts/1.png' } as AttachedFile,
})
const stat = (value: number, status: StatStatus): StatMark => ({
  id: 's',
  version: 1,
  value,
  status,
})

describe('проверка показов', () => {
  it('показов нет — и проверять нечего', () => {
    assert.equal(statState(null, null), null)
    assert.equal(statState(fact(null), stat(5, 'approved')), null)
    assert.equal(
      statState({ outcome: 'missed', impressions: 5 }, stat(5, 'approved')),
      null,
    )
  })

  it('решение относится только к своему числу', () => {
    assert.equal(statState(fact(5), stat(5, 'returned')), 'returned')
    assert.equal(statState(fact(6), stat(5, 'approved')), 'none')
    assert.equal(statState(fact(5), null), 'none')
  })

  it('клиенту — только проверенное, и ноль тоже', () => {
    assert.ok(reportable(fact(0), stat(0, 'approved')))
    for (const mark of [
      null,
      stat(5, 'pending'),
      stat(5, 'returned'),
      stat(6, 'approved'),
    ]) {
      assert.ok(!reportable(fact(5), mark))
      assert.deepEqual(clientFact(fact(5), mark), {
        outcome: 'published',
        impressions: null,
        screenshot: null,
        unverified: true,
      })
    }
    assert.deepEqual(clientFact(fact(0), stat(0, 'approved')), fact(0))
    // «Нет данных» — не «на проверке».
    assert.deepEqual(clientFact(fact(null), null), fact(null))
  })
})
