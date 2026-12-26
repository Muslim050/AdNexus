import assert from 'node:assert/strict'
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, it } from 'node:test'
import { openClient } from './db/neon'
import { format, person, setupStand, single } from './db/stand'

/** Миграции до `last` включительно — база, какой она была перед следующей. */
function migrationsUpTo(last: number) {
  const dir = mkdtempSync(join(tmpdir(), 'adn-sql-'))
  cpSync('drizzle', dir, { recursive: true })
  const journal = join(dir, 'meta/_journal.json')
  const all = JSON.parse(readFileSync(journal, 'utf8'))
  all.entries = all.entries.filter((e: { idx: number }) => e.idx <= last)
  writeFileSync(journal, JSON.stringify(all))
  after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

/** Бренд с договором — запросом: схема кода новее этой базы. */
async function oldBrand() {
  const db = await openClient()
  try {
    const { rows } = await db.query(
      `with a as (insert into advertisers (name) values ('Бренд') returning id)
       insert into contracts (advertiser_id, number)
       select id, 'Д-1' from a returning id, advertiser_id`,
    )
    return { id: rows[0].advertiser_id, contract: { id: rows[0].id } }
  } finally {
    await db.end()
  }
}

let client: Awaited<ReturnType<typeof oldBrand>>
setupStand(async () => {
  client = await oldBrand()
}, migrationsUpTo(15))

/** Как drizzle-kit: вся миграция — одна транзакция. */
async function migrate(
  db: Awaited<ReturnType<typeof openClient>>,
  name: string,
) {
  await db.query('begin')
  try {
    const file = readFileSync(`drizzle/${name}.sql`, 'utf8')
    for (const statement of file.split('--> statement-breakpoint')) {
      await db.query(statement)
    }
    await db.query('commit')
  } catch (err) {
    await db.query('rollback')
    throw err
  }
}

it('0016 переносит каждую выплату в поступление с одним зачётом', async () => {
  const db = await openClient()
  try {
    const paid = await single(client, (await format()).id)
    const orphan = await single(client, (await format()).id, {
      contractId: null,
    })
    const pay = (id: string, amount: number, comment: string) =>
      db.query(
        `insert into booking_payments (booking_id, amount, paid_at, comment, created_by)
         values ($1, $2, '2026-03-10T07:00:00Z', $3, 'касса')`,
        [id, amount, comment],
      )
    await pay(paid.id, 100.5, 'первая')
    await pay(paid.id, 600_000, 'вторая')
    await pay(orphan.id, 1, 'без договора')

    const apply = () => migrate(db, '0016_payments')
    // Деньги без договора потерялись бы: миграция не проходит целиком.
    await assert.rejects(apply(), /contract_id/)
    const { rows } = await db.query(`select to_regclass('payments') as made`)
    assert.equal(rows[0].made, null)

    await db.query('delete from booking_payments where booking_id = $1', [
      orphan.id,
    ])
    await apply()
    const moved = await db.query(
      `select p.id = old.id as same_id, p.contract_id, p.amount, p.comment,
         p.created_by, p.paid_at = old.paid_at and p.created_at = old.created_at as same_time,
         a.booking_id, a.amount as credited
       from payments p
       join booking_payments old on old.id = p.id
       join payment_allocations a on a.payment_id = p.id
       order by p.seq`,
    )
    assert.deepEqual(
      moved.rows,
      [
        ['100.50', 'первая'],
        ['600000.00', 'вторая'],
      ].map(([amount, comment]) => ({
        same_id: true,
        contract_id: client.contract.id,
        amount,
        comment,
        created_by: 'касса',
        same_time: true,
        booking_id: paid.id,
        credited: amount,
      })),
    )
  } finally {
    await db.end()
  }
})

it('0017 даёт прежним заказам срок договора, если он не прошёл', async () => {
  const db = await openClient()
  try {
    const manager = await person('manager')
    const { id: contract } = client.contract
    await db.query(
      `update contracts set payment_date = '2026-03-10' where id = $1`,
      [contract],
    )
    // 10 марта 23:30 и 11 марта 00:30 по Ташкенту.
    for (const at of ['2026-03-10T18:30:00Z', '2026-03-10T19:30:00Z']) {
      await db.query(
        `insert into orders (advertiser_id, contract_id, campaign_name, manager_id, request_key, created_by, created_at)
         values ($1, $2, 'Весна', $3, gen_random_uuid(), 'тест', $4)`,
        [client.id, contract, manager.id, at],
      )
    }
    await migrate(db, '0017_payment_due')
    const { rows } = await db.query(
      'select payment_due::text as due from orders order by created_at',
    )
    assert.deepEqual(
      rows.map((r) => r.due),
      ['2026-03-10', null],
    )
  } finally {
    await db.end()
  }
})

it('0018 не удаляет копию, пока в ней есть выплата без поступления', async () => {
  const db = await openClient()
  const left = async () =>
    (await db.query(`select to_regclass('booking_payments') as t`)).rows[0].t
  try {
    const late = await single(client, (await format()).id)
    await db.query(
      `insert into booking_payments (booking_id, amount, paid_at, created_by)
       values ($1, 5, now(), 'старая версия')`,
      [late.id],
    )
    await assert.rejects(
      migrate(db, '0018_drop_booking_payments'),
      /1 выплат нет в payments/,
    )
    assert.ok(await left())
    await db.query('delete from booking_payments where booking_id = $1', [
      late.id,
    ])
    await migrate(db, '0018_drop_booking_payments')
    assert.equal(await left(), null)
    // Сами поступления на месте.
    const { rows } = await db.query('select count(*)::int as n from payments')
    assert.equal(rows[0].n, 2)
  } finally {
    await db.end()
  }
})

it('0030 отправляет прежние показы на проверку, а пустые — нет', async () => {
  const db = await openClient()
  try {
    // Между 0018 и 0030 таблица фактов не менялась в этих полях.
    const [counted, empty, missed] = [
      await single(client, (await format()).id),
      await single(client, (await format()).id),
      await single(client, (await format()).id),
    ]
    const add = (id: string, outcome: string, impressions: number | null) =>
      db.query(
        `insert into booking_facts (booking_id, outcome, impressions, created_by)
         values ($1, $2, $3, 'Анна')`,
        [id, outcome, impressions],
      )
    await add(counted.id, 'published', 0)
    await add(empty.id, 'published', null)
    await add(missed.id, 'missed', null)
    await migrate(db, '0030_fact_stats')
    const { rows } = await db.query(
      `select booking_id, version, value::int, status, created_by, created_by_id, measured_on
       from fact_stats`,
    )
    assert.deepEqual(rows, [
      {
        booking_id: counted.id,
        version: 1,
        value: 0,
        status: 'pending',
        created_by: 'Анна',
        created_by_id: null,
        measured_on: null,
      },
    ])
  } finally {
    await db.end()
  }
})
