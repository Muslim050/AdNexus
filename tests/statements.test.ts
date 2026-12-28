import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { describe, it } from 'node:test'
import { eq, sql } from 'drizzle-orm'
import writeExcelFile from 'write-excel-file/node'
import { getDb } from '@/db'
import { auditLog, payments, statementRows } from '@/db/schema'
import { addContractPayment, deletePayment } from '@/app/actions/payments'
import {
  importStatement,
  previewStatement,
  type StatementState,
} from '@/app/actions/statements'
import { financeRows } from '@/lib/data/finance'
import { listStatements, statementAccounts } from '@/lib/data/statements'
import { MAX_STATEMENT_ROWS, type StatementRow } from '@/lib/statement'
import type { Role } from '@/lib/roles'
import { addDays, todayTashkent } from '@/lib/week'
import {
  as,
  brand,
  changesNothing,
  during,
  forbidden,
  formData,
  person,
  setupStand,
  succeeded,
} from './db/stand'
import { revalidated } from './stubs/cache'

type Person = Awaited<ReturnType<typeof person>>
let finance: Person
const others: Person[] = []
setupStand(async () => {
  finance = await person('finance')
  const client = await brand()
  for (const role of [
    'director',
    'manager',
    'editor',
    'data',
    'viewer',
  ] as Role[]) {
    others.push(await person(role))
  }
  others.push(await person('advertiser', client.id))
})

const yesterday = addDays(todayTashkent(), -1)
let accounts = 0
const newAccount = () => `2020800000000000${1000 + ++accounts}`

type Line = {
  day?: string
  ref?: string
  payer?: string
  debit?: number
  credit?: number
  purpose?: string
}
const HEAD = [
  'Дата',
  '№ документа',
  'Плательщик',
  'Расход',
  'Приход',
  'Назначение',
]

/** Выписка файлом, как её присылает форма. */
async function statement(lines: Line[], head = HEAD) {
  const cell = (value: string | number | undefined) =>
    value === undefined ? null : { value }
  const sheet = [
    head.map((value) => ({ value })),
    ...lines.map((l) => [
      cell(l.day ?? yesterday),
      cell(l.ref),
      cell(l.payer ?? 'ООО Плательщик'),
      cell(l.debit),
      cell(l.credit),
      cell(l.purpose ?? ''),
    ]),
  ]
  const bytes = await writeExcelFile(sheet).toBuffer()
  return new File([new Uint8Array(bytes)], 'vypiska.xlsx')
}

const form = (fields: Record<string, string>, file: File) => {
  const fd = formData(fields)
  fd.set('file', file)
  return fd
}

/** Строки на экране. */
async function look(file: File, account: string) {
  const state = await as(finance, () =>
    previewStatement(form({ account }, file)),
  )
  assert.ok(state.preview, JSON.stringify(state))
  return state.preview
}

type Pick = [number, string, boolean?]
const sending = (
  file: File,
  account: string,
  picks: Pick[],
  requestKey: string = crypto.randomUUID(),
) =>
  form(
    {
      account,
      requestKey,
      columns: JSON.stringify({
        date: 0,
        ref: 1,
        payer: 2,
        debit: 3,
        credit: 4,
        purpose: 5,
      }),
      rows: JSON.stringify(picks),
    },
    file,
  )
/** Отправка со страницы: файл тот же, что был на экране. */
async function send(fd: FormData, who = finance) {
  const bytes = Buffer.from(await (fd.get('file') as File).arrayBuffer())
  fd.set('checksum', createHash('sha256').update(bytes).digest('hex'))
  return as(who, () => importStatement(fd))
}

const paidOn = (contractId: string) =>
  getDb().select().from(payments).where(eq(payments.contractId, contractId))
const statuses = (rows: StatementRow[]) => rows.map((r) => r.status)
const stale = (state: StatementState) =>
  assert.ok(state.stale && state.error, JSON.stringify(state))

describe('просмотр выписки', () => {
  it('находит договоры и ничего не пишет', async () => {
    const a = await brand()
    const file = await statement([
      { ref: '1', credit: 500, purpose: `Оплата ${a.contract.number}` },
      { ref: '2', credit: 700, purpose: 'Без номера' },
      { ref: '3', debit: 90, purpose: 'Комиссия' },
    ])
    const preview = await changesNothing(() => look(file, newAccount()))
    assert.deepEqual(statuses(preview.rows), ['ready', 'review', 'expense'])
    assert.equal(preview.rows[0].contractId, a.contract.id)
    assert.equal(preview.rows[0].line, 2)
  })

  it('непонятные столбцы просит указать', async () => {
    const file = await statement(
      [{ credit: 5 }],
      ['Раз', 'Два', 'Три', 'Четыре', 'Пять', 'Шесть'],
    )
    const state = await as(finance, () =>
      previewStatement(form({ account: newAccount() }, file)),
    )
    assert.deepEqual(Object.keys(state.errors ?? {}).sort(), [
      'credit',
      'date',
      'purpose',
    ])
    assert.equal(state.preview?.columns.length, 6)
  })

  it('негодный файл и счёт — ошибкой у поля', async () => {
    const ask = async (file: File, account = newAccount()) =>
      (await as(finance, () => previewStatement(form({ account }, file))))
        .errors
    const xls = new Uint8Array(600)
    xls.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])
    assert.match((await ask(new File([xls], 'a.xls')))?.file ?? '', /\.xls\./)
    assert.ok((await ask(new File(['текст'], 'a.xlsx')))?.file)
    assert.ok((await ask(new File([], 'a.xlsx')))?.file)
    assert.match(
      (await ask(new File([new Uint8Array(901 * 1024)], 'a.xlsx')))?.file ?? '',
      /900 КБ/,
    )
    assert.ok((await ask(await statement([])))?.file)
    assert.ok((await ask(await statement([{ credit: 1 }]), 'счёт'))?.account)
  })

  it('ячейку на краю листа не разбирает', async () => {
    const sheet: { value: string }[][] = Array.from({ length: 5001 }, () => [])
    sheet[5000] = [{ value: 'край' }]
    const bytes = await writeExcelFile(sheet).toBuffer()
    const file = new File([new Uint8Array(bytes)], 'a.xlsx')
    const state = await as(finance, () =>
      previewStatement(form({ account: newAccount() }, file)),
    )
    assert.match(state.errors?.file ?? '', /слишком большая/)
  })

  it('предел строк: ровно столько — можно, на одну больше — нет', async () => {
    const lines = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ ref: `${i}`, credit: 1 }))
    const full = await look(
      await statement(lines(MAX_STATEMENT_ROWS)),
      newAccount(),
    )
    assert.equal(full.rows.length, MAX_STATEMENT_ROWS)
    const over = await statement(lines(MAX_STATEMENT_ROWS + 1))
    const state = await as(finance, () =>
      previewStatement(form({ account: newAccount() }, over)),
    )
    assert.match(state.errors?.file ?? '', /1000 строк/)
  })
})

describe('внесение выписки', () => {
  it('вносит отмеченное авансом, остальное запоминает', async () => {
    const [a, b] = [await brand(), await brand()]
    const account = newAccount()
    const file = await statement([
      { ref: '1', credit: 500, purpose: `Оплата ${a.contract.number}` },
      { ref: '2', credit: 700.55, purpose: 'Без номера' },
      { ref: '3', debit: 90 },
      { ref: '4', credit: 10, purpose: b.contract.number },
    ])
    succeeded(
      await send(
        sending(file, account, [
          [2, a.contract.id],
          [3, b.contract.id],
        ]),
      ),
    )
    const [paid] = await paidOn(a.contract.id)
    assert.equal(paid.amount, '500.00')
    assert.equal(paid.createdBy, finance.name)
    // Начало дня по Ташкенту.
    assert.equal(
      paid.paidAt.toISOString(),
      new Date(`${yesterday}T00:00:00+05:00`).toISOString(),
    )
    const rows = await as(finance, financeRows)
    const of = (id: string) => rows.find((r) => r.contractId === id)
    assert.equal(of(a.contract.id)?.advance, 500)
    assert.equal(of(b.contract.id)?.advance, 700.55)

    const [last] = await as(finance, listStatements)
    assert.equal(last.account, account)
    assert.deepEqual(
      [last.total, last.imported, last.left, last.expense, last.removed],
      [4, 2, 1, 1, 0],
    )
    assert.equal(Number(last.amount), 1200.55)
    assert.equal((await as(finance, statementAccounts))[0], account)
    assert.ok(revalidated.has('/orders/finance'))
    const [entry] = await getDb()
      .select()
      .from(auditLog)
      .where(eq(auditLog.rowId, paid.id))
    assert.equal(entry.actor, finance.name)
  })

  it('повтор файла не добавляет ничего', async () => {
    const a = await brand()
    const account = newAccount()
    const file = await statement([
      { ref: '1', credit: 500, purpose: a.contract.number },
    ])
    succeeded(await send(sending(file, account, [[2, a.contract.id]])))
    const again = await look(file, account)
    assert.deepEqual(statuses(again.rows), ['done'])
    assert.ok(again.before)
    stale(
      await changesNothing(() =>
        send(sending(file, account, [[2, a.contract.id, true]])),
      ),
    )
    assert.equal((await paidOn(a.contract.id)).length, 1)
  })

  it('повтор той же формы отвечает успехом и не вносит второй раз', async () => {
    const a = await brand()
    const file = await statement([{ credit: 5, purpose: a.contract.number }])
    const fd = () => sending(file, account, [[2, a.contract.id]], key)
    const [account, key] = [newAccount(), crypto.randomUUID()]
    succeeded(await send(fd()))
    succeeded(await changesNothing(() => send(fd())))
    assert.equal((await paidOn(a.contract.id)).length, 1)
  })

  it('с тем же ключом другой файл или другие отметки — не успех', async () => {
    const a = await brand()
    const [account, key] = [newAccount(), crypto.randomUUID()]
    const lines = [
      { ref: '1', credit: 5, purpose: a.contract.number },
      { ref: '2', credit: 6, purpose: a.contract.number },
    ]
    const file = await statement(lines)
    const one: Pick[] = [[2, a.contract.id]]
    succeeded(await send(sending(file, account, one, key)))
    const refuse = async (fd: FormData) => {
      const state = await changesNothing(() => send(fd))
      stale(state)
      assert.match(state.error ?? '', /прошлой отправкой.*не внесена/)
    }
    const other = await statement([{ ...lines[0], ref: '9' }])
    await refuse(sending(other, account, one, key))
    await refuse(sending(file, newAccount(), one, key))
    await refuse(sending(file, account, [...one, [3, a.contract.id]], key))
    await refuse(sending(file, account, [[3, a.contract.id]], key))
    const b = await brand()
    await refuse(sending(file, account, [[2, b.contract.id]], key))
    const columns = sending(file, account, one, key)
    columns.set('columns', JSON.stringify({ date: 0, credit: 4, purpose: 5 }))
    await refuse(columns)
  })

  it('вносит только тот файл, который показали', async () => {
    const a = await brand()
    const line = { ref: '1', credit: 5, purpose: a.contract.number }
    const account = newAccount()
    const { checksum } = await look(await statement([line]), account)
    const changed = await statement([{ ...line, credit: 500 }])
    const fd = sending(changed, account, [[2, a.contract.id]])
    fd.set('checksum', checksum)
    stale(await changesNothing(() => as(finance, () => importStatement(fd))))
  })

  it('номер, день и сумма совпали, а плательщик другой — решает человек', async () => {
    const [a, b] = [await brand(), await brand()]
    const account = newAccount()
    const line = { ref: '1', credit: 5 }
    const file = await statement([
      { ...line, payer: 'ООО А', purpose: a.contract.number },
      { ...line, payer: 'ООО Б', purpose: b.contract.number },
    ])
    succeeded(await send(sending(file, account, [[2, a.contract.id]])))
    const second = (force: boolean) =>
      send(sending(file, account, [[3, b.contract.id, force]]))
    assert.deepEqual(statuses((await look(file, account)).rows), [
      'done',
      'similar',
    ])
    stale(await changesNothing(() => second(false)))
    succeeded(await second(true))
    stale(await changesNothing(() => second(true)))
    assert.equal((await paidOn(b.contract.id)).length, 1)
  })

  it('файл без заголовков: первая операция на месте', async () => {
    const a = await brand()
    const account = newAccount()
    const row = [yesterday, '1', 'ООО А', null, 5, a.contract.number].map(
      (value) => (value ? { value } : null),
    )
    const bytes = await writeExcelFile([row, row]).toBuffer()
    const file = new File([new Uint8Array(bytes)], 'a.xlsx')
    succeeded(await send(sending(file, account, [[1, a.contract.id]])))
    const { rows } = await look(file, account)
    assert.deepEqual(
      rows.map((r) => [r.line, r.status]),
      [
        [1, 'done'],
        [2, 'done'],
      ],
    )
  })

  it('о том же файле под другим счётом предупреждает', async () => {
    const a = await brand()
    const file = await statement([{ credit: 5, purpose: a.contract.number }])
    const account = newAccount()
    succeeded(await send(sending(file, account, [[2, a.contract.id]])))
    const { before } = await look(file, `UZ${account}`)
    assert.ok(before.includes(`другой счёт — ${account}`), before)
  })

  it('сбой после записи поступлений откатывает и их', async () => {
    const a = await brand()
    const account = newAccount()
    const file = await statement([{ credit: 5, purpose: a.contract.number }])
    const db = getDb()
    await db.execute(sql`create function fail_rows() returns trigger language plpgsql
      as $$ begin raise exception 'сбой'; end $$`)
    await db.execute(
      sql.raw(`create trigger fail_rows before insert on statement_rows
        for each row when (new.account = '${account}') execute function fail_rows()`),
    )
    try {
      await changesNothing(() =>
        assert.rejects(send(sending(file, account, [[2, a.contract.id]]))),
      )
      assert.equal((await paidOn(a.contract.id)).length, 0)
    } finally {
      await db.execute(sql`drop trigger fail_rows on statement_rows`)
      await db.execute(sql`drop function fail_rows()`)
    }
  })

  it('без номера операции повтор вносит только человек', async () => {
    const a = await brand()
    const account = newAccount()
    const file = await statement([{ credit: 5, purpose: a.contract.number }])
    succeeded(await send(sending(file, account, [[2, a.contract.id]])))
    assert.deepEqual(statuses((await look(file, account)).rows), ['similar'])
    stale(
      await changesNothing(() =>
        send(sending(file, account, [[2, a.contract.id]])),
      ),
    )
    succeeded(await send(sending(file, account, [[2, a.contract.id, true]])))
    assert.equal((await paidOn(a.contract.id)).length, 2)
  })

  it('две одинаковые строки одного файла без номеров — тоже вопрос', async () => {
    const a = await brand()
    const line = { credit: 5, purpose: a.contract.number }
    const file = await statement([line, line])
    const both = (force: boolean): Pick[] => [
      [2, a.contract.id],
      [3, a.contract.id, force],
    ]
    const account = newAccount()
    stale(await changesNothing(() => send(sending(file, account, both(false)))))
    succeeded(await send(sending(file, account, both(true))))
    assert.equal((await paidOn(a.contract.id)).length, 2)
  })

  it('внесённое руками замечает', async () => {
    const a = await brand()
    succeeded(
      await as(finance, () =>
        addContractPayment(
          {},
          formData({
            contractId: a.contract.id,
            requestKey: crypto.randomUUID(),
            amount: '500',
            date: yesterday,
            time: '23:30',
          }),
        ),
      ),
    )
    const file = await statement([
      { ref: '1', credit: 500, purpose: a.contract.number },
    ])
    assert.deepEqual(statuses((await look(file, newAccount())).rows), [
      'similar',
    ])
    stale(await send(sending(file, newAccount(), [[2, a.contract.id]])))
  })

  it('удалили поступление — операцию можно внести снова', async () => {
    const a = await brand()
    const account = newAccount()
    const file = await statement([
      { ref: '1', credit: 500, purpose: a.contract.number },
    ])
    succeeded(await send(sending(file, account, [[2, a.contract.id]])))
    const [paid] = await paidOn(a.contract.id)
    succeeded(await as(finance, () => deletePayment(paid.id)))
    const [last] = await as(finance, listStatements)
    assert.deepEqual([last.imported, last.removed], [1, 1])
    assert.equal(Number(last.amount), 0)
    assert.deepEqual(statuses((await look(file, account)).rows), ['ready'])
    succeeded(await send(sending(file, account, [[2, a.contract.id]])))
  })

  it('всё или ничего: негодная строка не даёт внести остальные', async () => {
    const a = await brand()
    const file = await statement([
      { ref: '1', credit: 500, purpose: a.contract.number },
      { ref: '2', debit: 90 },
    ])
    const refuse = async (picks: Pick[]) => {
      const state = await changesNothing(() =>
        send(sending(file, newAccount(), picks)),
      )
      assert.ok(state.error, JSON.stringify(state))
    }
    const { id } = a.contract
    await refuse([])
    await refuse([
      [2, id],
      [3, id],
    ])
    await refuse([
      [2, id],
      [9, id],
    ])
    await refuse([[2, crypto.randomUUID()]])
    await refuse([[2, '']])
  })

  it('две загрузки сразу дают одно поступление', async () => {
    const a = await brand()
    for (const ref of ['1', undefined]) {
      const account = newAccount()
      const file = await statement([
        { ref, credit: ref ? 11 : 12, purpose: a.contract.number },
      ])
      const was = (await paidOn(a.contract.id)).length
      // Обе прочитали базу до чужой записи и ждут очереди счёта.
      const results = await during(
        (tx) =>
          tx.query(`select pg_advisory_xact_lock(hashtext($1))`, [
            `statement:${account}`,
          ]),
        () =>
          Promise.all(
            [1, 2].map(() =>
              send(sending(file, account, [[2, a.contract.id]])),
            ),
          ),
        2,
      )
      assert.equal(results.filter((r) => r.ok).length, 1)
      stale(results.find((r) => !r.ok) ?? {})
      assert.equal((await paidOn(a.contract.id)).length, was + 1)
    }
  })

  it('та же операция в базе не ляжет второй раз и в обход проверки', async () => {
    const a = await brand()
    const account = newAccount()
    const file = await statement([
      { ref: '1', credit: 500, purpose: a.contract.number },
    ])
    succeeded(await send(sending(file, account, [[2, a.contract.id]])))
    const [row] = await getDb()
      .select()
      .from(statementRows)
      .where(eq(statementRows.account, account))
    await assert.rejects(
      getDb()
        .insert(statementRows)
        .values({ ...row, id: crypto.randomUUID(), line: 99 }),
    )
  })

  it('запоминает столбцы счёта', async () => {
    const a = await brand()
    const account = newAccount()
    const head = ['Раз', 'Два', 'Три', 'Четыре', 'Пять', 'Шесть']
    const line = { ref: '1', credit: 5, purpose: a.contract.number }
    succeeded(
      await send(
        sending(await statement([line], head), account, [[2, a.contract.id]]),
      ),
    )
    const next = await look(
      await statement([{ ...line, ref: '2' }], head),
      account,
    )
    assert.equal(next.map.credit, 4)
    assert.equal(next.rows.length, 1)
  })
})

it('выписку видят и вносят только финансы и администратор', async () => {
  const a = await brand()
  const file = await statement([{ credit: 5, purpose: a.contract.number }])
  for (const other of others) {
    const fd = sending(file, newAccount(), [[2, a.contract.id]])
    await changesNothing(async () => {
      await forbidden(other, () => previewStatement(fd))
      await forbidden(other, () => importStatement(fd))
      await forbidden(other, listStatements)
      await forbidden(other, statementAccounts)
    })
  }
  const admin = await person('admin')
  succeeded(
    await send(sending(file, newAccount(), [[2, a.contract.id]]), admin),
  )
})
