import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  auditEvents,
  auditFilters,
  auditSearch,
  type AuditNames,
  type AuditRow,
} from './audit'

const at = new Date('2026-12-26T07:00:00Z')
const names: AuditNames = {
  names: new Map([
    ['f', 'Пост'],
    ['m1', 'Анна'],
    ['m2', 'Борис'],
  ]),
  orderOf: new Map([['i', 'Заказ № 12']]),
}
const row = (more: Partial<AuditRow>): AuditRow => ({
  tx: 1,
  at,
  actor: 'Анна',
  entity: 'contracts',
  rowId: 'r',
  action: 'update',
  context: { number: 'Д-12' },
  before: {},
  after: {},
  ...more,
})
/** Строки — по порядку записи, как их пишет база. */
const only = (...rows: AuditRow[]) => {
  const events = auditEvents(rows.toReversed(), names)
  assert.equal(events.length, 1)
  return events[0]
}

describe('событие журнала', () => {
  it('скидка договора: было и стало', () => {
    const event = only(
      row({ before: { discount: 10 }, after: { discount: 15 } }),
    )
    assert.equal(event.text, 'Договор Д-12 изменён')
    assert.equal(event.section, 'contracts')
    assert.deepEqual(event.changes, [
      { label: 'Скидка', from: '10%', to: '15%' },
    ])
  })

  it('пусто — это «пусто», а не пропуск', () => {
    const { changes } = only(
      row({ before: { end_date: null }, after: { end_date: '2027-01-31' } }),
    )
    assert.deepEqual(changes, [
      { label: 'Окончание', from: 'пусто', to: '31.01.2027' },
    ])
    const back = only(
      row({ before: { end_date: '2027-01-31' }, after: { end_date: null } }),
    )
    assert.equal(back.changes[0].to, 'пусто')
  })

  it('пароль — только отметка', () => {
    const event = only(
      row({
        entity: 'users',
        context: { login: 'anna' },
        after: { hash: true },
      }),
    )
    assert.equal(event.text, 'Учётная запись anna изменена')
    assert.deepEqual(event.changes, [
      { label: 'Пароль изменён', from: null, to: null },
    ])
  })

  it('цена: первая назначена, следующая — с прежней', () => {
    const price = (before: AuditRow['before']) =>
      only(
        row({
          entity: 'prices',
          action: 'insert',
          context: { format_id: 'f', package_id: null },
          before,
          after: { price: 900000, valid_from: '2027-02-01', format_id: 'f' },
        }),
      )
    assert.equal(price({}).text, 'Цена формата «Пост» назначена')
    const next = price({ price: 700000 })
    assert.equal(next.text, 'Цена формата «Пост» изменена')
    assert.equal(next.changes[0].from?.replace(/\s/g, ' '), '700 000 сум')
    assert.equal(next.changes[1].from, null)
  })

  it('отмена заказа — одно событие с перечнем', () => {
    const gone = { action: 'delete' as const }
    const event = only(
      row({
        ...gone,
        entity: 'payment_allocations',
        context: { amount: 70000 },
        before: { amount: 70000 },
      }),
      row({
        ...gone,
        entity: 'bookings',
        context: {
          date: '2027-01-25',
          time: '12:00',
          format_id: 'f',
          order_item_id: 'i',
        },
        before: { amount: 500000, created_by: 'Анна' },
      }),
      row({
        ...gone,
        entity: 'orders',
        context: { number: 12 },
        before: { number: 12, manager_id: 'm1', created_by: 'Анна' },
      }),
    )
    assert.equal(event.text, 'Заказ № 12 отменён')
    assert.deepEqual(
      event.changes.map((c) => [c.label, c.from]),
      [
        ['Менеджер', 'Анна'],
        ['Кто внёс', 'Анна'],
      ],
    )
    assert.equal(event.lines.length, 2)
    assert.equal(event.lines[1].text, 'Публикация 25.01.2027 12:00, Пост снята')
    assert.deepEqual(
      event.lines[1].changes.map((c) => c.label),
      ['Сумма'],
    )
  })

  it('загрузка прайса мимо кабинета — с источником', () => {
    const added = {
      entity: 'prices' as const,
      action: 'insert' as const,
      context: { format_id: 'f' },
      after: { price: 1, created_by: 'Прайс 2027' },
    }
    const labels = (actor: string) =>
      only(row({ ...added, actor })).changes.map((c) => c.label)
    assert.deepEqual(labels(''), ['Цена', 'Кто внёс'])
    assert.deepEqual(labels('Анна'), ['Цена'])
  })

  it('ответственный — именем, неизвестный id не показываем', () => {
    const event = only(
      row({
        entity: 'advertisers',
        context: { name: 'Кола', kind: 'brand' },
        before: { manager_id: 'm1' },
        after: { manager_id: 'нет-такого' },
      }),
    )
    assert.deepEqual(event.changes, [
      { label: 'Ответственный', from: 'Анна', to: 'запись удалена' },
    ])
  })

  it('разные транзакции — разные события, порядок прежний', () => {
    const events = auditEvents(
      [row({ tx: 9 }), row({ tx: 8 }), row({ tx: 9 })],
      names,
    )
    assert.deepEqual(
      events.map((e) => e.lines.length),
      [1, 0],
    )
  })
})

describe('причина и второстепенные строки', () => {
  const moved = (action: AuditRow['action']) =>
    row({
      entity: 'booking_events',
      action,
      context: { kind: 'moved' },
      [action === 'insert' ? 'after' : 'before']: { reason: 'Попросил клиент' },
    })
  const booking = { date: '2027-01-25', time: '12:00', format_id: 'f' }

  it('причина переноса видна сразу, а не среди прочего', () => {
    const event = only(
      row({
        entity: 'bookings',
        context: booking,
        before: { date: '2027-01-20' },
        after: { date: '2027-01-25' },
      }),
      moved('insert'),
    )
    assert.deepEqual(event.notes, [
      {
        text: 'Перенос',
        changes: [{ label: 'Причина', from: null, to: 'Попросил клиент' }],
      },
    ])
    assert.deepEqual(event.lines, [])
  })

  it('снятая вместе с бронью история переносов — не новость', () => {
    const event = only(
      moved('delete'),
      row({ entity: 'bookings', action: 'delete', context: booking }),
    )
    assert.deepEqual(event.notes, [])
    assert.equal(event.lines.length, 1)
  })

  it('формат сразу с ценой: расчётная цена — со значением', () => {
    const event = only(
      row({
        entity: 'placement_formats',
        action: 'insert',
        context: { name: 'Пост' },
        after: { price_per_impression: 150, impressions: 1000 },
      }),
      row({
        entity: 'prices',
        action: 'insert',
        context: { format_id: 'f' },
        after: { price: 900000 },
      }),
    )
    assert.deepEqual(
      event.lines[0].changes.map((c) => c.label),
      ['Цена показа', 'Показы'],
    )
  })
})

describe('отбор в адресе', () => {
  const id = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
  const none = { section: '', actor: '', from: '', to: '', q: '' } as const

  it('туда и обратно без потерь', () => {
    const filters = {
      section: 'payments',
      actor: id,
      from: '2026-12-01',
      to: '2026-12-26',
      q: '№ Д-12 & Ко',
    } as const
    const sp = Object.fromEntries(new URLSearchParams(auditSearch(filters, 3)))
    assert.deepEqual(auditFilters(sp), { ...filters, page: 3 })
  })

  it('без страницы — первая, пустой отбор — пустой адрес', () => {
    assert.equal(auditSearch({ ...none, section: 'prices' }), 'section=prices')
    assert.equal(auditSearch({ ...none, q: '  ' }), '')
  })

  it('чужое и битое — как не выбранное', () => {
    for (const page of ['0', '-1', 'abc', '1.5', '1e99', '']) {
      const sp = { section: 'zzz', actor: '123', from: 'abc', to: '', page }
      assert.deepEqual(auditFilters(sp), { ...none, page: 1 })
    }
    assert.equal(auditFilters({ actor: 'none' }).actor, 'none')
    assert.equal(auditFilters({ section: ['access', 'x'] }).section, 'access')
    assert.equal(auditFilters({ q: 'я'.repeat(500) }).q.length, 100)
    assert.equal(auditFilters({ q: '\0Д-1\0' }).q, 'Д-1')
  })
})
