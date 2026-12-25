import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { approvalAtRelease, latestMaterial, materialState } from './materials'

const v = (version: number, status: 'pending' | 'approved' | 'returned') => ({
  version,
  status,
})

describe('materialState', () => {
  it('без версий — нет материала', () => {
    assert.equal(materialState([]), 'none')
    assert.equal(latestMaterial([]), null)
  })

  it('одна версия — её статус', () => {
    assert.equal(materialState([v(1, 'approved')]), 'approved')
  })

  it('новая версия сбрасывает согласование, порядок списка не важен', () => {
    assert.equal(materialState([v(1, 'approved'), v(2, 'pending')]), 'pending')
    assert.equal(materialState([v(2, 'pending'), v(1, 'approved')]), 'pending')
    assert.equal(
      materialState([v(10, 'returned'), v(9, 'approved'), v(2, 'approved')]),
      'returned',
    )
  })
})

describe('approvalAtRelease', () => {
  it('новый факт запоминает согласование', () => {
    assert.equal(approvalAtRelease('published', true, null), true)
    assert.equal(approvalAtRelease('published', false, null), false)
  })

  it('факт до появления согласования остаётся без оценки', () => {
    const old = { outcome: 'published', materialApproved: null } as const
    assert.equal(approvalAtRelease('published', false, old), null)
  })

  it('«не вышла» без оценки, но переправленная в «вышла» оценивается', () => {
    assert.equal(approvalAtRelease('missed', false, null), null)
    const missed = { outcome: 'missed', materialApproved: null } as const
    assert.equal(approvalAtRelease('published', false, missed), false)
  })
})
