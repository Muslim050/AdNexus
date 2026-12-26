import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  checksClearance,
  clearanceNotes,
  clearanceOf,
  contractBadge,
  withoutTerms,
} from './clearance'

const clear = { late: 0, need: 0, prepaid: 0, until: null }
const plain = (notes: string[]) => notes.map((n) => n.replace(/\s/g, ' '))

describe('clearanceOf', () => {
  it('долга нет — допуск есть, и без причин', () => {
    const c = clearanceOf(clear)
    assert.equal(c.state, 'cleared')
    assert.deepEqual(clearanceNotes(c), [])
    // Разрешение без долга ничего не меняет.
    assert.equal(
      clearanceOf({ ...clear, until: '2027-01-10' }).state,
      'cleared',
    )
  })

  it('просрочка — нет, с разрешением — по нему', () => {
    const late = clearanceOf({ ...clear, late: 1_500_000 })
    assert.equal(late.state, 'blocked')
    assert.deepEqual(plain(clearanceNotes(late)), [
      'По договору просрочено 1 500 000 сум',
    ])
    const permitted = clearanceOf({
      ...clear,
      late: 1_500_000,
      until: '2027-01-10',
    })
    assert.equal(permitted.state, 'permitted')
    assert.deepEqual(plain(clearanceNotes(permitted)), [
      'По договору просрочено 1 500 000 сум, выход разрешён до 10.01.2027',
    ])
  })

  it('предоплата: не хватает 1 тийина — нет; разрешение её не заменяет', () => {
    const half = { ...clear, need: 500, prepaid: 499.99, until: '2027-01-10' }
    assert.equal(clearanceOf(half).state, 'blocked')
    assert.equal(clearanceOf({ ...half, prepaid: 500 }).state, 'cleared')
    assert.equal(clearanceOf({ ...half, late: 1 }).state, 'blocked')
    assert.deepEqual(plain(clearanceNotes(clearanceOf(half))), [
      'Предоплата: зачтено 499,99 сум из 500 сум',
    ])
  })
})

it('метка договора: просрочка важнее, разрешение предоплату не прячет', () => {
  const label = (late: number, until: string | null, unpaid: number) =>
    contractBadge({ late, until, unpaid }).label
  assert.equal(label(0, null, 0), 'Есть допуск')
  assert.equal(label(0, null, 1), 'Не хватает предоплаты')
  assert.equal(label(5, null, 1), 'Нет допуска')
  assert.equal(label(5, '2027-01-10', 1), 'Не хватает предоплаты')
  assert.equal(label(5, '2027-01-10', 0), 'По разрешению')
})

it('без сумм остаётся только «есть» или «нет»', () => {
  assert.equal(withoutTerms(null), null)
  const c = clearanceOf({ ...clear, late: 5, until: '2027-01-10' })
  assert.deepEqual(withoutTerms(c), { ...clear, state: 'cleared' })
})

it('проверяем вышедшую, но не факт, внесённый до правила', () => {
  assert.equal(checksClearance('published', null), true)
  assert.equal(checksClearance('missed', null), false)
  const before = (
    outcome: 'published' | 'missed',
    paymentCleared: boolean | null,
  ) => checksClearance('published', { outcome, paymentCleared })
  assert.equal(before('published', null), false)
  assert.equal(before('published', false), true)
  assert.equal(before('missed', null), true)
})
