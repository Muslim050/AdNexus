import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { attentionReasons } from './today'

const row = {
  date: '2027-01-05',
  time: '18:00',
  status: 'active',
  fact: null,
  materials: [{ version: 1, status: 'approved' }],
  clearance: { state: 'cleared' },
} as const
const base = { ...row, materials: [...row.materials] }
const at = (time: string) => new Date(`2027-01-05T${time}+05:00`)
const labels = (
  over: Partial<Parameters<typeof attentionReasons>[0]>,
  now = at('10:00:00'),
) => attentionReasons({ ...base, ...over }, now).map((r) => r.label)

describe('attentionReasons', () => {
  it('принята и согласована — ничего', () => {
    assert.deepEqual(labels({}), [])
  })

  it('материал: нет, ждёт, вернули', () => {
    assert.deepEqual(labels({ materials: [] }), ['Нет материала'])
    assert.deepEqual(
      labels({
        materials: [
          { version: 2, status: 'pending' },
          { version: 1, status: 'approved' },
        ],
      }),
      ['На согласовании'],
    )
    assert.deepEqual(
      labels({ materials: [{ version: 1, status: 'returned' }] }),
      ['На доработке'],
    )
  })

  it('без допуска — причина до выхода, по разрешению и без договора — нет', () => {
    const blocked = { clearance: { state: 'blocked' } } as const
    assert.deepEqual(labels(blocked), ['Нет допуска'])
    assert.deepEqual(labels(blocked, at('18:00:00')), ['Факт не внесён'])
    assert.deepEqual(labels({ clearance: { state: 'permitted' } }), [])
    assert.deepEqual(labels({ clearance: null }), [])
  })

  it('новая заявка без материала — две причины', () => {
    assert.deepEqual(labels({ status: 'sent', materials: [] }), [
      'Новая заявка',
      'Нет материала',
    ])
  })

  it('со времени выхода нужен только факт', () => {
    const over = { status: 'sent', materials: [] } as const
    assert.deepEqual(
      labels({ ...over, materials: [] }, at('17:59:59')).length,
      2,
    )
    assert.deepEqual(labels({ ...over, materials: [] }, at('18:00:00')), [
      'Факт не внесён',
    ])
  })

  it('факт внесён — ничего, даже без материала', () => {
    for (const outcome of ['published', 'missed'] as const) {
      assert.deepEqual(
        labels({ fact: { outcome }, materials: [] }, at('19:00:00')),
        [],
      )
    }
  })
})
