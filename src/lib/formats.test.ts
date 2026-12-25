import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { groupByChannel, isSingleSlot, nameInChannel } from './formats'

describe('isSingleSlot', () => {
  it('одна публикация — да, серия и услуга — нет', () => {
    assert.equal(isSingleSlot({ kind: 'slot', slotsPerUnit: 1 }), true)
    assert.equal(isSingleSlot({ kind: 'slot', slotsPerUnit: 2 }), false)
    assert.equal(isSingleSlot({ kind: 'slot', slotsPerUnit: 10 }), false)
    assert.equal(isSingleSlot({ kind: 'service', slotsPerUnit: 1 }), false)
  })
})

describe('groupByChannel', () => {
  const f = (name: string, channel: string | null, category = '') => ({
    name,
    channel,
    category,
  })

  it('канал, без него раздел, без раздела — «Другие форматы»', () => {
    const groups = groupByChannel([
      f('Старый', null),
      f('Статья UZ', null, 'Сайт'),
      f('Пост', 'Telegram Основной', 'Telegram'),
      f('Статья RU', null, 'Сайт'),
      f('Серия', 'Telegram Основной', 'Telegram'),
    ])
    assert.deepEqual(
      groups.map((g) => [g.label, g.formats.map((x) => x.name)]),
      [
        ['Другие форматы', ['Старый']],
        ['Сайт', ['Статья UZ', 'Статья RU']],
        ['Telegram Основной', ['Пост', 'Серия']],
      ],
    )
  })

  it('пустой список — без групп', () => {
    assert.deepEqual(groupByChannel([]), [])
  })
})

describe('nameInChannel', () => {
  it('убирает канал только из начала названия', () => {
    const channel = 'Telegram Основной'
    assert.equal(
      nameInChannel({ name: 'Telegram Основной — Рекламный пост', channel }),
      'Рекламный пост',
    )
    assert.equal(nameInChannel({ name: 'Свой пост', channel }), 'Свой пост')
    assert.equal(
      nameInChannel({ name: 'Статья UZ', channel: null }),
      'Статья UZ',
    )
  })
})
