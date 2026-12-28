import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  actRows,
  docState,
  isDocKind,
  orderRows,
  rowsTotal,
  type DocSource,
} from './documents'

type Item = DocSource['items'][number]
const slot = (
  id: string,
  outcome: string | null,
  date = '2027-01-10',
): Item['slots'][number] => ({
  id,
  date,
  time: '10:00',
  formatName: 'Пост',
  amount: '100.10',
  fact: outcome ? { outcome } : null,
})
const service = (
  id: string,
  doneAt: string | null,
): Item['services'][number] => ({
  id,
  name: 'Съёмка',
  unit: '',
  quantity: 1,
  note: '',
  dueDate: '2027-01-12',
  startDate: null,
  doneAt,
})
const item = (more: Partial<Item>): Item => ({
  id: 'i1',
  name: 'Пакет',
  unit: '',
  quantity: 1,
  discount: '0',
  amount: '300.30',
  slots: [],
  services: [],
  ...more,
})
const DONE = '2027-01-11T10:00:00.000Z'
const keys = (i: Item, taken: string[] = [], until = '') =>
  actRows({ items: [i] }, new Set(taken), until).map((r) => r.key)

describe('строки акта', () => {
  it('только вышедшие публикации и выполненные услуги', () => {
    const i = item({
      slots: [slot('a', 'published'), slot('b', 'missed'), slot('c', null)],
      services: [service('s', DONE), service('t', null)],
    })
    assert.deepEqual(keys(i), ['a', 's'])
    // Цена пакета разложена по публикациям: у услуги своей нет.
    const rows = actRows({ items: [i] }, new Set())
    assert.deepEqual(
      rows.map((r) => r.amount),
      [100.1, null],
    )
    assert.equal(rowsTotal(rows), 100.1)
  })

  it('что уже в другом акте, второй раз не идёт', () => {
    const i = item({ slots: [slot('a', 'published'), slot('b', 'published')] })
    assert.deepEqual(keys(i, ['a']), ['b'])
    assert.deepEqual(keys(i, ['a', 'b']), [])
  })

  it('позиция без публикаций — целиком и когда готова вся', () => {
    const half = item({ services: [service('s', DONE), service('t', null)] })
    assert.deepEqual(keys(half), [])
    const whole = item({ services: [service('s', DONE), service('t', DONE)] })
    assert.deepEqual(keys(whole), ['i1'])
    assert.equal(rowsTotal(actRows({ items: [whole] }, new Set())), 300.3)
    assert.deepEqual(keys(whole, ['i1']), [])
    // Все строки сняли — закрывать нечего.
    assert.deepEqual(keys(item({})), [])
  })

  it('дата включительно, день услуги — по Ташкенту', () => {
    const i = item({
      slots: [
        slot('a', 'published', '2027-01-31'),
        slot('b', 'published', '2027-02-01'),
      ],
      // В Ташкенте это уже 1 февраля.
      services: [service('s', '2027-01-31T20:00:00.000Z')],
    })
    assert.deepEqual(keys(i, [], '2027-01-31'), ['a'])
    assert.deepEqual(keys(i, [], '2027-02-01'), ['a', 'b', 's'])
  })
})

describe('счёт и спецификация', () => {
  it('все позиции; даты — только в спецификации', () => {
    const items = [
      item({ slots: [slot('a', null)], discount: '10.00' }),
      item({ id: 'i2', name: 'Съёмка', services: [service('s', null)] }),
    ]
    const [bill, spec] = [
      orderRows({ items }, false),
      orderRows({ items }, true),
    ]
    assert.deepEqual(bill[0].about, ['Скидка 10 %'])
    assert.equal(spec[0].about.length, 2)
    assert.match(spec[0].about[0], /10:00 — Пост$/)
    assert.match(spec[1].about[0], /^до /)
    assert.equal(rowsTotal(bill), 600.6)
  })

  it('сумма без ошибок округления', () => {
    assert.equal(rowsTotal([{ amount: 0.1 }, { amount: 0.2 }]), 0.3)
  })
})

it('состояние: аннулирован важнее, подписанный остаётся подписанным', () => {
  const at = { voidedAt: null, signed: false, replaced: false }
  assert.equal(docState(at), 'draft')
  assert.equal(docState({ ...at, replaced: true }), 'old')
  assert.equal(docState({ ...at, signed: true, replaced: true }), 'signed')
  assert.equal(docState({ ...at, voidedAt: 'x', replaced: true }), 'void')
  assert.ok(isDocKind('act'))
  assert.ok(!isDocKind('toString'))
})

it('количество не сливается с единицей, где уже есть число', () => {
  const rows = (quantity: number) =>
    orderRows({ items: [item({ quantity, unit: '1 пост' })] }, false)
  assert.equal(rows(2)[0].quantity, '2 × 1 пост')
  assert.equal(rows(1)[0].quantity, '1 пост')
})

it('в спецификации у баннера — период показа, у услуги — срок', () => {
  const banner = { ...service('b', null), note: 'Главная · Mobile' }
  const about = (startDate: string | null) =>
    orderRows(
      { items: [item({ services: [{ ...banner, startDate }] })] },
      true,
    )[0].about[0]
  assert.match(
    about('2027-01-01'),
    /^показ 01\.01\.2027 — 12\.01\.2027 — Съёмка, .*Главная · Mobile$/,
  )
  assert.match(about(null), /^до 12\.01\.2027 — /)
})
