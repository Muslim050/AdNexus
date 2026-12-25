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
import { brand, format, setupStand, single } from './db/stand'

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

let client: Awaited<ReturnType<typeof brand>>
setupStand(async () => {
  client = await brand()
}, migrationsUpTo(15))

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

    // Как drizzle-kit: вся миграция — одна транзакция.
    const apply = async () => {
      await db.query('begin')
      try {
        const file = readFileSync('drizzle/0016_payments.sql', 'utf8')
        for (const statement of file.split('--> statement-breakpoint')) {
          await db.query(statement)
        }
        await db.query('commit')
      } catch (err) {
        await db.query('rollback')
        throw err
      }
    }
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
