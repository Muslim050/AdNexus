import assert from 'node:assert/strict'
import { it } from 'node:test'
import { migrate, migrationsUpTo } from './db/migrations'
import { openClient } from './db/neon'
import { setupStand } from './db/stand'

setupStand(async () => {}, migrationsUpTo(35))

/** Запросы — как у кода до 0036: про новые колонки он не знает. */
it('0036 не меняет прежние материалы и факты, прежний код пишет как раньше', async () => {
  const db = await openClient()
  try {
    const { rows } = await db.query(
      `with f as (insert into placement_formats (name, color) values ('Пост', '#0E7745') returning id)
       insert into bookings (date, time, format_id, campaign_name, created_by)
       select '2027-01-05', '12:00', id, 'К', 'М' from f returning id`,
    )
    const booking = rows[0].id as string
    const upload = (version: number) =>
      db.query(
        `insert into booking_materials (booking_id, version, file, created_by)
         values ($1, $2, $3, 'М')`,
        [booking, version, JSON.stringify({ pathname: `bookings/${version}` })],
      )
    await upload(1)
    await db.query(
      `insert into booking_facts (booking_id, outcome, created_by) values ($1, 'missed', 'М')`,
      [booking],
    )
    await migrate(db, '0036_delivery')
    await upload(2)

    const { rows: materials } = await db.query(
      `select file->>'pathname' as path, text from booking_materials order by version`,
    )
    assert.deepEqual(materials, [
      { path: 'bookings/1', text: '' },
      { path: 'bookings/2', text: '' },
    ])
    const { rows: facts } = await db.query(
      'select conditions_met from booking_facts',
    )
    assert.deepEqual(facts, [{ conditions_met: null }])
    await assert.rejects(
      db.query(
        `insert into booking_materials (booking_id, version, created_by) values ($1, 3, 'М')`,
        [booking],
      ),
      /booking_materials_content_check/,
    )
  } finally {
    await db.end()
  }
})
