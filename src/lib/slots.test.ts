import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { canPick, chosenPlace, placesOf, slotState, slotTimes } from './slots'

const at = (iso: string) => new Date(`${iso}+05:00`)
const date = '2027-01-05'
const state = (
  now: string,
  more: Partial<Parameters<typeof slotState>[0]> = {},
) =>
  slotState({
    date,
    time: '12:00',
    taken: false,
    check: undefined,
    now: at(now),
    ...more,
  })
const over = { blocked: false, text: 'лимит' }
const closed = { blocked: true, text: 'закрыт' }

describe('slotState', () => {
  it('границы дедлайна и выхода', () => {
    assert.equal(state('2027-01-05T08:59:59'), 'free')
    assert.equal(state('2027-01-05T09:00:00'), 'late')
    assert.equal(state('2027-01-05T11:59:59'), 'late')
    assert.equal(state('2027-01-05T12:00:00'), 'past')
  })
  it('занятое — занято и до выхода, и после', () => {
    for (const now of ['2027-01-04T12:00:00', '2027-01-06T12:00:00']) {
      assert.equal(state(now, { taken: true, check: closed }), 'busy')
    }
  })
  it('правила канала: закрытый день важнее дедлайна, прошедшее — обоих', () => {
    assert.equal(state('2027-01-04T12:00:00', { check: closed }), 'blocked')
    assert.equal(state('2027-01-05T10:00:00', { check: closed }), 'blocked')
    assert.equal(state('2027-01-05T13:00:00', { check: closed }), 'past')
    assert.equal(state('2027-01-04T12:00:00', { check: over }), 'over')
    assert.equal(state('2027-01-05T10:00:00', { check: over }), 'late')
  })
})

it('после дедлайна и сверх правил выбирает только сотрудник', () => {
  const picks = (staff: boolean) =>
    (['free', 'late', 'over', 'busy', 'past', 'blocked'] as const).filter((s) =>
      canPick(s, staff),
    )
  assert.deepEqual(picks(true), ['free', 'late', 'over'])
  assert.deepEqual(picks(false), ['free'])
})

it('время брони вне обычного встаёт по порядку, обычное не повторяется', () => {
  assert.deepEqual(
    slotTimes([{ time: '22:15' }, { time: '10:00' }, { time: '10:25' }]),
    [
      '09:00',
      '10:00',
      '10:25',
      '12:00',
      '14:00',
      '16:00',
      '18:00',
      '20:00',
      '22:15',
    ],
  )
})

describe('площадки', () => {
  const format = (id: string, more = {}) => ({
    id,
    name: id,
    channel: null as string | null,
    kind: 'slot' as const,
    slotsPerUnit: 1,
    packageOnly: false,
    isActive: true,
    ...more,
  })
  const formats = [
    format('статья'),
    format('анонс', { channel: 'Telegram', packageOnly: true }),
    format('серия', { channel: 'Telegram', slotsPerUnit: 10 }),
    format('пост', { channel: 'Telegram' }),
    format('старый', { isActive: false }),
    { ...format('услуга'), kind: 'service' as const },
  ]
  const names = (single: boolean) =>
    placesOf(formats, single).map((p) => [
      p.label,
      ...p.formats.map((f) => f.id),
    ])

  it('каналы первыми; снятое, пакетное и услуги не предлагаем', () =>
    assert.deepEqual(names(false), [
      ['Telegram', 'серия', 'пост'],
      ['статья', 'статья'],
    ]))
  it('заявке — только форматы одной публикации', () =>
    assert.deepEqual(names(true), [
      ['Telegram', 'пост'],
      ['статья', 'статья'],
    ]))
  it('id из адреса; чужой — первая площадка; площадок нет — null', () => {
    const places = placesOf(formats)
    assert.equal(chosenPlace(places, 'пост')?.format.id, 'пост')
    assert.equal(chosenPlace(places, 'пост')?.place.label, 'Telegram')
    for (const id of ['старый', undefined, ['пост']]) {
      assert.equal(chosenPlace(places, id)?.format.id, 'серия')
    }
    assert.equal(chosenPlace([], 'пост'), null)
  })
})
