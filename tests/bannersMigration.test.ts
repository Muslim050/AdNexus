import assert from 'node:assert/strict'
import { it } from 'node:test'
import { migrate, migrationsUpTo } from './db/migrations'
import { openClient } from './db/neon'
import { setupStand } from './db/stand'

setupStand(async () => {}, migrationsUpTo(34))

/** Запросы — как у кода до 0035: про новые колонки он не знает. */
it('0035 узнаёт баннеры прайса, а прежний код после неё пишет услуги как раньше', async () => {
  const db = await openClient()
  try {
    const format = async (name: string, unit: string, kind = 'service') =>
      (
        await db.query(
          `insert into placement_formats (name, color, unit, kind)
           values ($1, '#0E7745', $2, $3) returning id`,
          [name, unit, kind],
        )
      ).rows[0].id as string
    const visible = await format('Баннер', '1000 vCPM')
    await format('Стандарт', '1000 CPM')
    await format('Комплект баннеров', '1 концепция')
    await format('Публикация', '1000 CPM', 'slot')
    await migrate(db, '0035_banners')

    const { rows } = await db.query(
      'select name, banner from placement_formats order by name',
    )
    assert.deepEqual(rows, [
      { name: 'Баннер', banner: 'vcpm' },
      { name: 'Комплект баннеров', banner: null },
      { name: 'Публикация', banner: null },
      { name: 'Стандарт', banner: 'cpm' },
    ])

    await db.query(
      `with u as (insert into users (login, name, role, salt, hash)
         values ('m', 'М', 'manager', '', '') returning id),
       a as (insert into advertisers (name) values ('Бренд') returning id),
       c as (insert into contracts (advertiser_id, number)
         select id, 'Д-1' from a returning id, advertiser_id),
       o as (insert into orders (advertiser_id, contract_id, campaign_name, manager_id, request_key, created_by)
         select c.advertiser_id, c.id, 'К', u.id, gen_random_uuid(), 'М' from c, u returning id)
       insert into order_items (order_id, format_id, quantity, name, amount)
       select o.id, $1, 300, 'Баннер', 1 from o`,
      [visible],
    )
    const { rows: added } = await db.query(
      `insert into order_services (order_item_id, format_id, name, quantity, due_date)
       select id, format_id, name, quantity, '2027-01-31' from order_items
       returning start_date, pool_id, pool_load`,
    )
    assert.deepEqual(added, [
      { start_date: null, pool_id: null, pool_load: null },
    ])
    // Триггер журнала пересоздан и пишет.
    const { rows: log } = await db.query(
      `select after from audit_log where entity = 'order_services'`,
    )
    assert.equal(log.length, 1)
    assert.ok(!('pool_id' in log[0].after))
  } finally {
    await db.end()
  }
})
