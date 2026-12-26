import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  formatRefusal,
  groupByChannel,
  isSingleSlot,
  nameInChannel,
} from './formats'

describe('isSingleSlot', () => {
  it('одна публикация — да, серия и услуга — нет', () => {
    const f = { kind: 'slot' as const, slotsPerUnit: 1, packageOnly: false }
    assert.equal(isSingleSlot(f), true)
    assert.equal(isSingleSlot({ ...f, slotsPerUnit: 2 }), false)
    assert.equal(isSingleSlot({ ...f, slotsPerUnit: 10 }), false)
    assert.equal(isSingleSlot({ ...f, kind: 'service' }), false)
  })

  it('формат «только в пакете» — нет', () => {
    assert.equal(
      isSingleSlot({ kind: 'slot', slotsPerUnit: 1, packageOnly: true }),
      false,
    )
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

describe('formatRefusal', () => {
  const f = (over = {}) => ({
    id: 'f',
    kind: 'slot' as const,
    slotsPerUnit: 1,
    packageOnly: false,
    isActive: true,
    ...over,
  })

  it('обычную публикацию бронируем', () => {
    assert.equal(formatRefusal(f()), null)
    assert.equal(formatRefusal(f(), 'другой'), null)
  })

  it('услуга, серия, отключённый и неизвестный — отказ', () => {
    assert.match(formatRefusal(f({ kind: 'service' })) ?? '', /услуга/)
    assert.match(formatRefusal(f({ slotsPerUnit: 10 })) ?? '', /выходов: 10/)
    assert.match(formatRefusal(f({ packageOnly: true })) ?? '', /пакет/)
    assert.match(
      formatRefusal(f({ kind: 'service', packageOnly: true })) ?? '',
      /пакет/,
    )
    assert.equal(formatRefusal(f({ isActive: false })), 'Формат не найден')
    assert.equal(formatRefusal(undefined), 'Формат не найден')
  })

  it('бронь, которая уже на таком формате, править можно', () => {
    assert.equal(formatRefusal(f({ slotsPerUnit: 10 }), 'f'), null)
    assert.equal(formatRefusal(f({ isActive: false }), 'f'), null)
    assert.equal(formatRefusal(f({ packageOnly: true }), 'f'), null)
    assert.notEqual(formatRefusal(f({ slotsPerUnit: 10 }), 'другой'), null)
  })
})
