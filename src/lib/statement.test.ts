import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  applySaved,
  columnErrors,
  columnLetter,
  columnOptions,
  contractFinder,
  dataRows,
  firstChoices,
  guessColumns,
  headerIndex,
  keepChoices,
  looksRepeated,
  operationKey,
  printKey,
  readAccount,
  readAmount,
  readColumns,
  readMoment,
  readStatement,
  saveColumns,
  sumKey,
  type Cell,
  type ColumnMap,
  type KnownPayments,
} from './statement'

const NOTHING: KnownPayments = { operations: [], prints: [], payments: [] }
const contracts = [
  { id: 'a', number: 'Д-1', client: 'Альфа' },
  { id: 'b', number: 'Д-12', client: 'Бета' },
]

describe('заголовки', () => {
  it('узнаёт столбцы и не берёт расход за приход', () => {
    assert.deepEqual(
      guessColumns([
        'Дата операции',
        '№ документа',
        'Наименование плательщика',
        'Сумма расхода',
        'Сумма прихода',
        'Назначение платежа',
        'Валюта',
      ]),
      {
        date: 0,
        ref: 1,
        payer: 2,
        debit: 3,
        credit: 4,
        purpose: 5,
        currency: 6,
      },
    )
    assert.deepEqual(guessColumns(['Sana', 'Debet', 'Kredit', 'Maqsad']), {
      date: 0,
      debit: 1,
      credit: 2,
      purpose: 3,
    })
  })

  it('находит таблицу под шапкой банка', () => {
    const sheet: Cell[][] = [
      ['Выписка по счёту', null, null],
      ['Период', '01.12.2026', '27.12.2026'],
      [null, null, null],
      ['Дата', 'Кредит', 'Назначение'],
      [new Date('2026-12-01'), 100, 'Оплата'],
    ]
    assert.equal(headerIndex(sheet), 3)
    assert.deepEqual(
      dataRows(sheet, 3).map((r) => r.line),
      [5],
    )
    assert.equal(headerIndex([]), -1)
    // Незнакомые заголовки: слово из строки данных их не перевесит.
    assert.equal(
      headerIndex([
        ['Раз', 'Два', 'Три'],
        ['01.12.2026', 'Плательщик', 'Назначение'],
        [null, 'ООО Плательщик', 'Оплата'],
      ]),
      0,
    )
  })

  it('без заголовков первая операция остаётся операцией', () => {
    const sheet: Cell[][] = [
      ['01.12.2026', 'ООО Альфа', 100, 'Оплата'],
      ['02.12.2026', 'ООО Бета', 200, 'Аванс'],
      ['Главный бухгалтер', 'Иванова', null, null],
    ]
    const header = headerIndex(sheet)
    assert.equal(header, -1)
    assert.deepEqual(
      dataRows(sheet, header).map((r) => r.line),
      [1, 2, 3],
    )
    assert.deepEqual(
      columnOptions(sheet, header).map((c) => c.label),
      ['Столбец A', 'Столбец B', 'Столбец C', 'Столбец D'],
    )
    // Остаток над таблицей — с датой и числом, но заголовок всё равно узнаём.
    assert.equal(
      headerIndex([['Остаток', '01.12.2026', 5], ['Дата', 'Приход'], sheet[0]]),
      1,
    )
  })

  it('незнакомый заголовок узнаёт и под остатком на начало', () => {
    const head = ['Проводка', 'Оборот Дт', 'Оборот Кт', 'Текст']
    for (const above of [
      ['Остаток на начало', 1500000],
      ['Период', '01.12.2026', '27.12.2026'],
    ]) {
      const sheet = [['АКБ Банк', 'Выписка по счёту'], above, head]
      assert.equal(headerIndex(sheet), 2)
    }
  })

  it('прошлый выбор годится, только пока столбцы на месте', () => {
    const header = ['Дата', 'Сумма', 'Текст']
    const map = { date: 0, credit: 1, purpose: 2 }
    const saved = saveColumns(header, map)
    assert.deepEqual(applySaved(header, saved), map)
    assert.deepEqual(applySaved(['Дата', 'Код', 'Сумма'], saved), {
      date: 0,
      credit: 2,
    })
  })

  it('выбор из формы: чужое поле, чужой столбец и повтор', () => {
    assert.deepEqual(readColumns({ date: 0 }, 3), { date: 0 })
    for (const bad of [
      null,
      [],
      { date: 3 },
      { date: -1 },
      { x: 1 },
      { date: '0' },
    ]) {
      assert.equal(readColumns(bad, 3), null)
    }
    assert.deepEqual(Object.keys(columnErrors({})).sort(), [
      'credit',
      'date',
      'purpose',
    ])
    const errors = columnErrors({ date: 0, credit: 1, debit: 1, purpose: 2 })
    assert.deepEqual(Object.keys(errors).sort(), ['credit', 'debit'])
  })

  it('подписи столбцов', () => {
    assert.equal(columnLetter(0), 'A')
    assert.equal(columnLetter(25), 'Z')
    assert.equal(columnLetter(26), 'AA')
    assert.deepEqual(columnOptions([['Дата', null]], 0), [
      { index: 0, label: 'A · Дата' },
      { index: 1, label: 'Столбец B' },
    ])
  })
})

describe('ячейки', () => {
  it('дата: из Excel и текстом', () => {
    const day = (cell: Cell) => readMoment(cell)?.day
    assert.deepEqual(readMoment(new Date('2026-12-05T10:29:59.999Z')), {
      day: '2026-12-05',
      time: '10:30',
    })
    assert.deepEqual(readMoment('5.12.2026 09:05:11'), {
      day: '2026-12-05',
      time: '09:05',
    })
    assert.equal(day('2026-12-05'), '2026-12-05')
    assert.equal(day('05/12/2026'), '2026-12-05')
    for (const bad of [
      '',
      '31.02.2026',
      '05.12.26',
      'Итого',
      46000,
      null,
      true,
    ]) {
      assert.equal(readMoment(bad), null, String(bad))
    }
    // Время без даты Excel отдаёт 1899 годом.
    assert.equal(readMoment(new Date('1899-12-31T10:00:00Z')), null)
    assert.equal(readMoment('05.12.2026 25:00'), null)
  })

  it('сумма: разряды и дробь в любой записи', () => {
    for (const [cell, value] of [
      ['1 234 567,89', 1234567.89],
      ['1\u00a0234\u202f567.89', 1234567.89],
      ['1,234,567.89', 1234567.89],
      ['1.234.567,89', 1234567.89],
      ['1.234.567', 1234567],
      ['1500000', 1500000],
      ['0,5', 0.5],
      [1500000.004, 1500000],
      ['-100', -100],
      ['0,00', 0],
      [0, 0],
    ] as const) {
      assert.equal(readAmount(cell), value, String(cell))
    }
    for (const empty of ['', ' ', '-', null])
      assert.equal(readAmount(empty), null)
  })

  it('сумму, которую можно прочесть двояко, не угадывает', () => {
    for (const bad of [
      '1,234',
      '1.234',
      '1,234,56',
      '12.34.567',
      '1.23,456',
      'сто',
      '1e5',
      '99999999999999',
      true,
      new Date(),
    ]) {
      assert.equal(readAmount(bad), false, String(bad))
    }
  })

  it('счёт', () => {
    assert.equal(readAccount('2020 8000-1234'), '202080001234')
    for (const bad of ['', '1234', 'счёт №5', '1'.repeat(35)]) {
      assert.equal(readAccount(bad), '')
    }
  })
})

describe('договор в назначении', () => {
  const found = (purpose: string, list = contracts) =>
    contractFinder(list)(purpose).map((c) => c.id)

  it('целым словом', () => {
    assert.deepEqual(found('Оплата по дог. Д-1 от 01.12'), ['a'])
    assert.deepEqual(found('Оплата по договору №Д-12.'), ['b'])
    assert.deepEqual(found('Оплата Д-1, Д-12'), ['a', 'b'])
    for (const other of ['Д-123', 'Д-1/2', 'АД-1', 'А-Д-1', 'без номера', '']) {
      assert.deepEqual(found(other), [], other)
    }
  })

  it('кириллица и латиница, регистр и тире', () => {
    const list = [{ id: 'k', number: 'КОМ–5', client: '' }]
    assert.deepEqual(found('оплата kom-5', list), ['k'])
  })

  it('номер из одних цифр — только после слова «договор»', () => {
    const list = [{ id: 'n', number: '15', client: '' }]
    assert.deepEqual(found('За 15 публикаций', list), [])
    assert.deepEqual(found('По договору 15', list), ['n'])
    assert.deepEqual(found('Дог. № 15 от 01.12', list), ['n'])
    assert.deepEqual(found('Договор №152', list), [])
    for (const other of ['По счёту №15', 'п/п N 15 за услуги', 'ИНН № 15']) {
      assert.deepEqual(found(other, list), [], other)
    }
  })

  it('знаки в номере — не шаблон', () => {
    const list = [{ id: 'x', number: 'A.1(2)', client: '' }]
    assert.deepEqual(found('оплата A.1(2) срочно', list), ['x'])
    assert.deepEqual(found('оплата AB1(2)', list), [])
  })
})

describe('строки выписки', () => {
  const map: ColumnMap = {
    date: 0,
    ref: 1,
    payer: 2,
    debit: 3,
    credit: 4,
    purpose: 5,
    currency: 6,
  }
  const today = '2026-12-28'
  type Line = Partial<
    Record<
      'date' | 'ref' | 'payer' | 'debit' | 'credit' | 'purpose' | 'currency',
      Cell
    >
  >
  const read = (lines: Line[], known: Partial<KnownPayments> = {}) =>
    readStatement(
      lines.map((l, i) => ({
        line: i + 2,
        cells: [
          l.date === undefined ? '05.12.2026' : l.date,
          l.ref ?? null,
          l.payer ?? 'ООО Альфа',
          l.debit ?? null,
          l.credit === undefined ? 1000 : l.credit,
          l.purpose ?? 'По договору Д-1',
          l.currency ?? null,
        ],
      })),
      map,
      { contracts, known: { ...NOTHING, ...known }, today },
    )
  const status = (line: Line, known?: Partial<KnownPayments>) =>
    read([line], known)[0].status

  it('приход с одним договором готов, остальное — на разбор', () => {
    const [row] = read([{ ref: '77' }])
    assert.equal(row.status, 'ready')
    assert.equal(row.contractId, 'a')
    assert.equal(row.amount, '1000.00')
    assert.equal(status({ purpose: 'Аванс' }), 'review')
    const [two] = read([{ purpose: 'Д-1 и Д-12' }])
    assert.equal(two.status, 'review')
    assert.equal(two.contractId, null)
  })

  it('расходы и ошибки', () => {
    assert.equal(status({ debit: 500, credit: 0 }), 'expense')
    assert.equal(status({ debit: 500 }), 'error')
    for (const line of [
      { credit: null },
      { credit: 0 },
      { credit: -5 },
      { credit: 'сто' },
      { date: null },
      { date: '29.12.2026' },
      { currency: 'USD' },
    ]) {
      assert.equal(status(line), 'error', JSON.stringify(line))
    }
    for (const currency of ['UZS', 'сум', '000', "so'm"]) {
      assert.equal(status({ currency }), 'ready', currency)
    }
    assert.equal(status({ date: '28.12.2026' }), 'ready')
  })

  it('внесённую операцию второй раз не даёт', () => {
    const key = operationKey('77', '2026-12-05', '1000.00')
    const operations = [{ key, payer: 'ООО АЛЬФА' }]
    assert.equal(status({ ref: '77' }, { operations }), 'done')
    // Тот же номер платёжки у другого платежа — другая операция.
    assert.equal(status({ ref: '77', credit: 2000 }, { operations }), 'ready')
    assert.deepEqual(
      read([{ ref: '77' }, { ref: '77' }]).map((r) => r.status),
      ['ready', 'done'],
    )
  })

  it('те же номер, день и сумма от другого плательщика — вопрос человеку', () => {
    const [, other, again] = read([
      { ref: '1' },
      { ref: '1', payer: 'ООО Бета' },
      { ref: '1', payer: 'ооо бета' },
    ])
    assert.equal(other.status, 'similar')
    assert.ok(looksRepeated(other, 'a'))
    assert.equal(again.status, 'done')
    // В прошлый раз столбец плательщика не выбрали: это может быть тот же.
    const key = operationKey('1', '2026-12-05', '1000.00')
    const operations = [{ key, payer: '' }]
    assert.equal(status({ ref: '1' }, { operations }), 'similar')
  })

  it('перечитали тот же файл — выбор человека остаётся', () => {
    const lines: Line[] = [
      { ref: '1' },
      { ref: '2', purpose: 'Аванс' },
      { ref: '3', purpose: 'Аванс', credit: 7 },
      { ref: '4' },
    ]
    const shown = read(lines)
    const old = firstChoices(shown)
    old.set(2, { checked: false, contractId: 'a' })
    old.set(3, { checked: true, contractId: 'b' })
    old.set(4, { checked: true, contractId: 'b' })
    const payments = [{ contractId: 'b', key: sumKey('2026-12-05', '7.00') }]
    const key = operationKey('4', '2026-12-05', '1000.00')
    const operations = [{ key, payer: 'ООО Альфа' }]
    const now = read(lines, { payments, operations })
    const kept = keepChoices(now, old, shown)
    assert.deepEqual(
      [...kept],
      [
        [2, { checked: false, contractId: 'a' }],
        [3, { checked: true, contractId: 'b' }],
        // Стала похожей на дубль: договор остался, отметка снята.
        [4, { checked: false, contractId: 'b' }],
      ],
    )
    // Предупреждение уже видели и отметили — отметка остаётся, пока такое же
    // поступление не прибавилось.
    old.set(4, { checked: true, contractId: 'b' })
    assert.equal(keepChoices(now, old, now).get(4)?.checked, true)
    const more = read(lines, {
      operations,
      payments: [...payments, ...payments],
    })
    assert.equal(keepChoices(more, old, now).get(4)?.checked, false)
  })

  it('одинаковые платежи с разными номерами законны, без номеров — вопрос', () => {
    assert.deepEqual(
      read([{ ref: '1' }, { ref: '2' }]).map((r) => r.status),
      ['ready', 'ready'],
    )
    const rows = read([{}, {}])
    assert.deepEqual(
      rows.map((r) => r.status),
      ['ready', 'similar'],
    )
    assert.ok(looksRepeated(rows[1], 'b'))
    const prints = [printKey('ООО Альфа', '2026-12-05', '1000.00')]
    assert.equal(status({}, { prints }), 'similar')
    assert.equal(status({ ref: '1' }, { prints }), 'ready')
  })

  it('такую же сумму, внесённую руками, замечает и при смене договора', () => {
    const payments = [{ contractId: 'b', key: sumKey('2026-12-05', '1000.00') }]
    const [own] = read([{ ref: '1', purpose: 'Д-12' }], { payments })
    assert.equal(own.status, 'similar')
    assert.ok(!looksRepeated(own, 'a'))
    const [other] = read([{ ref: '1' }], { payments })
    assert.equal(other.status, 'ready')
    assert.ok(looksRepeated(other, 'b'))
    assert.ok(!looksRepeated(other, 'a'))
  })
})
