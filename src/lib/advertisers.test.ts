import assert from 'node:assert/strict'
import { it } from 'node:test'
import { managerText } from './advertisers'

it('ответственный словами: нет, ведёт, больше не ведёт', () => {
  const manager = { name: 'Анна', role: 'manager', isActive: true } as const
  assert.equal(managerText({ manager: null }), 'Не назначен')
  assert.equal(managerText({ manager }), 'Анна')
  for (const gone of [{ isActive: false }, { role: 'viewer' as const }]) {
    assert.match(
      managerText({ manager: { ...manager, ...gone } }),
      /^Анна — больше не ведёт/,
    )
  }
})
