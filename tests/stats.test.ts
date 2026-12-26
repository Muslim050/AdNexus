import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { eq } from 'drizzle-orm'
import { getDb } from '@/db'
import { bookingFacts, bookings, clientReports, factStats } from '@/db/schema'
import { createReport } from '@/app/actions/clientReports'
import { deleteFact, reviewStat, saveFact } from '@/app/actions/facts'
import { StatBlock } from '@/components/facts/StatBlock'
import { ToastProvider } from '@/components/ui/Toast'
import { SessionProvider } from '@/components/session/SessionProvider'
import { bookingsBetween } from '@/lib/data/bookings'
import { factsForReport, listFacts } from '@/lib/data/facts'
import type { BookingFact } from '@/lib/facts'
import type { Role } from '@/lib/roles'
import { addDays, todayTashkent } from '@/lib/week'
import { openFile } from './db/market'
import {
  as,
  assign,
  brand,
  changesNothing,
  during,
  file,
  forbidden,
  format,
  formData,
  person,
  setupStand,
  single,
  succeeded,
} from './db/stand'

/* Показы: версии, проверка вторым человеком и что из этого видит клиент. */

type Person = Awaited<ReturnType<typeof person>>
const staff = {} as Record<Role, Person>
setupStand(async () => {
  for (const role of [
    'admin',
    'director',
    'manager',
    'finance',
    'editor',
    'data',
    'viewer',
  ] as const) {
    staff[role] = await person(role)
  }
})

// tsx собирает .jsx (наш Toast) по-старому: ему нужен React в глобальной области.
Object.assign(globalThis, { React })

const today = todayTashkent()
const out = addDays(today, -5)
const measured = addDays(today, -2)

/** Прошедшая публикация бренда, за которого отвечает менеджер. */
async function post(client?: Awaited<ReturnType<typeof brand>>) {
  const own = client ?? (await brand())
  const row = await single(own, (await format()).id, {
    date: out,
    status: 'active',
  })
  return { own, row }
}

const write = (who: Person, bookingId: string, over = {}) =>
  as(who, () =>
    saveFact(
      {},
      formData({
        bookingId,
        outcome: 'published',
        date: out,
        time: '12:00',
        impressions: '1234567',
        measuredOn: measured,
        source: 'статистика канала',
        ...over,
      }),
    ),
  )
const versions = (bookingId: string) =>
  getDb()
    .select()
    .from(factStats)
    .where(eq(factStats.bookingId, bookingId))
    .orderBy(factStats.version)
const review = (who: Person, statId: string, over = {}) =>
  as(who, () =>
    reviewStat(
      {},
      formData({ statId, seen: 'pending', decision: 'approved', ...over }),
    ),
  )
/** Показы внёс менеджер. */
async function entered() {
  const { own, row } = await post()
  succeeded(await write(staff.manager, row.id))
  const [stat] = await versions(row.id)
  return { own, row, stat }
}
const seenBy = async (who: Person, id: string) => {
  const found = (await as(who, () => bookingsBetween(out, out))).find(
    (r) => r.id === id,
  )
  assert.ok(found)
  return found
}
async function report(contractId: string) {
  const state = succeeded(
    await as(staff.manager, () =>
      createReport(
        {},
        formData({
          requestKey: crypto.randomUUID(),
          days: '90',
          note: '',
          contractId,
        }),
      ),
    ),
  )
  const rows = await getDb()
    .select()
    .from(clientReports)
    .where(eq(clientReports.contractId, contractId))
    .orderBy(clientReports.version)
  return { message: state.message ?? '', data: rows.at(-1)!.data }
}

describe('версии показов', () => {
  it('первая ждёт проверки и помнит, кто, когда и откуда', async () => {
    const { row } = await post()
    const { message } = succeeded(await write(staff.manager, row.id))
    assert.match(message ?? '', /Показы ждут проверки/)
    const [stat, ...more] = await versions(row.id)
    assert.equal(more.length, 0)
    assert.deepEqual(
      [stat.version, stat.value, stat.measuredOn, stat.source, stat.status],
      [1, 1_234_567, measured, 'статистика канала', 'pending'],
    )
    assert.equal(stat.createdById, staff.manager.id)
  })

  it('без даты замера и источника показы не принимаем', async () => {
    const { row } = await post()
    for (const [over, field] of [
      [{ measuredOn: '' }, 'measuredOn'],
      [{ measuredOn: addDays(today, 1) }, 'measuredOn'],
      [{ measuredOn: addDays(out, -1) }, 'measuredOn'],
      [{ source: '' }, 'source'],
    ] as const) {
      const state = await write(staff.manager, row.id, over)
      assert.deepEqual(Object.keys(state.errors ?? {}), [field])
    }
    assert.equal((await versions(row.id)).length, 0)
    // Сегодня и в день выхода — можно; без показов поля не нужны.
    succeeded(await write(staff.manager, row.id, { measuredOn: today }))
    succeeded(await write(staff.manager, row.id, { measuredOn: out }))
    const { row: later } = await post()
    succeeded(
      await write(staff.manager, later.id, {
        impressions: '',
        measuredOn: '',
        source: '',
      }),
    )
    assert.equal((await versions(later.id)).length, 0)
  })

  it('повтор и правка ссылки версию не создают', async () => {
    const { row, stat } = await entered()
    succeeded(await review(staff.data, stat.id))
    succeeded(await write(staff.manager, row.id))
    succeeded(
      await write(staff.manager, row.id, {
        link: 'https://t.me/a/1',
        time: '12:10',
        comment: 'правка',
      }),
    )
    const [only, ...more] = await versions(row.id)
    assert.deepEqual([only.status, more.length], ['approved', 0])
  })

  it('новое число, дата, источник или скриншот — новая версия на проверку', async () => {
    const { row, stat } = await entered()
    let over = {}
    let last = stat
    for (const change of [
      { impressions: '7654321' },
      { measuredOn: today },
      { source: 'отчёт редакции' },
      {
        screenshot: JSON.stringify({
          ...file(),
          pathname: `facts/${row.id}.png`,
        }),
      },
    ]) {
      succeeded(await review(staff.data, last.id))
      over = { ...over, ...change }
      succeeded(await write(staff.manager, row.id, over))
      const now = (await versions(row.id)).at(-1)!
      assert.deepEqual(
        [now.version, now.status],
        [last.version + 1, 'pending'],
        Object.keys(change)[0],
      )
      last = now
    }
    // Прежние версии с их решениями на месте.
    assert.deepEqual(
      (await versions(row.id)).map((v) => [v.value, v.status]).slice(0, 2),
      [
        [1_234_567, 'approved'],
        [7_654_321, 'approved'],
      ],
    )
  })

  it('прежние показы без источника: правка ссылки проверку не снимает', async () => {
    const { row, stat } = await entered()
    await getDb()
      .update(factStats)
      .set({ measuredOn: null, source: '', status: 'approved' })
      .where(eq(factStats.id, stat.id))
    const bare = { measuredOn: '', source: '' }
    succeeded(
      await write(staff.manager, row.id, { ...bare, link: 'https://t.me/a/2' }),
    )
    assert.deepEqual(
      (await versions(row.id)).map((v) => v.status),
      ['approved'],
    )
    // Другое число или возврат — уже по правилу.
    const other = await write(staff.manager, row.id, {
      ...bare,
      impressions: '9',
    })
    assert.deepEqual(Object.keys(other.errors ?? {}), ['measuredOn', 'source'])
    succeeded(
      await review(staff.data, stat.id, {
        seen: 'approved',
        decision: 'returned',
        comment: 'откуда?',
      }),
    )
    assert.ok((await write(staff.manager, row.id, bare)).errors?.source)
  })

  it('две правки разом: у каждой своя версия, в факте — последняя', async () => {
    const { row } = await entered()
    const states = await during(
      (tx) =>
        tx.query('select id from bookings where id = $1 for update', [row.id]),
      () =>
        Promise.all([
          write(staff.manager, row.id, { impressions: '111' }),
          write(staff.data, row.id, { impressions: '222' }),
        ]),
      2,
    )
    states.forEach(succeeded)
    const all = await versions(row.id)
    const [fact] = await getDb()
      .select()
      .from(bookingFacts)
      .where(eq(bookingFacts.bookingId, row.id))
    assert.deepEqual(
      all.map((v) => v.version),
      [1, 2, 3],
    )
    assert.equal(all[2].value, fact.impressions)
  })

  it('показы очистили или факт удалили и внесли снова — проверяют заново', async () => {
    const { row, stat } = await entered()
    succeeded(await review(staff.data, stat.id))
    succeeded(await write(staff.manager, row.id, { impressions: '' }))
    // Проверять нечего, пока числа нет.
    assert.ok(
      (
        await review(staff.data, stat.id, {
          seen: 'approved',
          decision: 'returned',
          comment: 'нет',
        })
      ).error,
    )
    succeeded(await write(staff.manager, row.id))
    const second = (await versions(row.id)).at(-1)!
    assert.deepEqual([second.version, second.status], [2, 'pending'])
    succeeded(await review(staff.data, second.id))
    succeeded(await as(staff.manager, () => deleteFact(row.id)))
    assert.equal((await versions(row.id)).length, 2)
    succeeded(await write(staff.manager, row.id))
    const third = (await versions(row.id)).at(-1)!
    assert.deepEqual([third.version, third.status], [3, 'pending'])
  })

  it('бронь сняли — версии ушли с ней', async () => {
    const { row } = await entered()
    await getDb().delete(bookings).where(eq(bookings.id, row.id))
    assert.equal((await versions(row.id)).length, 0)
  })
})

describe('проверка', () => {
  it('подтверждает другой сотрудник; повтор — тоже успех', async () => {
    for (const role of ['admin', 'director', 'data'] as const) {
      const { row, stat } = await entered()
      succeeded(await review(staff[role], stat.id))
      succeeded(await review(staff[role], stat.id))
      const [saved] = await versions(row.id)
      assert.deepEqual(
        [saved.status, saved.reviewedBy, saved.reviewComment],
        ['approved', staff[role].name, ''],
      )
    }
  })

  it('своё не проверяет никто, а тёзка может', async () => {
    const { row } = await post()
    succeeded(await write(staff.data, row.id))
    const [stat] = await versions(row.id)
    for (const over of [{}, { decision: 'returned', comment: 'сам себе' }]) {
      const state = await changesNothing(() =>
        review(staff.data, stat.id, over),
      )
      assert.match(state.error ?? '', /внесли вы/)
    }
    const namesake = await person('data')
    await getDb()
      .update(factStats)
      .set({ createdBy: namesake.name })
      .where(eq(factStats.id, stat.id))
    succeeded(await review(namesake, stat.id))
  })

  it('у прежних показов автора по id нет — проверит любой с правом', async () => {
    const { stat } = await entered()
    await getDb()
      .update(factStats)
      .set({ createdById: null })
      .where(eq(factStats.id, stat.id))
    succeeded(await review(staff.admin, stat.id))
  })

  it('кому нельзя, те не проверяют', async () => {
    const { own, stat } = await entered()
    for (const who of [
      staff.manager,
      staff.finance,
      staff.editor,
      staff.viewer,
      own.user,
    ]) {
      await forbidden(who, () =>
        reviewStat(
          {},
          formData({ statId: stat.id, seen: 'pending', decision: 'approved' }),
        ),
      )
    }
  })

  it('возврат — с комментарием; то же число снова идёт на проверку', async () => {
    const { row, stat } = await entered()
    const empty = await review(staff.data, stat.id, { decision: 'returned' })
    assert.ok(empty.errors?.comment)
    assert.equal((await versions(row.id))[0].status, 'pending')
    succeeded(
      await review(staff.data, stat.id, {
        decision: 'returned',
        comment: 'не тот пост',
      }),
    )
    succeeded(await write(staff.manager, row.id))
    const all = await versions(row.id)
    assert.deepEqual(
      all.map((v) => [v.status, v.reviewComment]),
      [
        ['returned', 'не тот пост'],
        ['pending', ''],
      ],
    )
  })

  it('число успели изменить — старое решение не проходит', async () => {
    // Число могло остаться тем же, а источник — уже другой.
    for (const over of [{ impressions: '5' }, { source: 'другой отчёт' }]) {
      const { row, stat } = await entered()
      succeeded(await write(staff.manager, row.id, over))
      const state = await changesNothing(() => review(staff.data, stat.id))
      assert.match(state.error ?? '', /уже изменили/)
    }
  })

  it('новую версию записывают в эту же секунду — решение её ждёт', async () => {
    const { row, stat } = await entered()
    const state = await during(
      async (tx) => {
        await tx.query('select id from bookings where id = $1 for update', [
          row.id,
        ])
        await tx.query(
          `insert into fact_stats (booking_id, version, value, created_by)
           values ($1, 2, 1234567, 'тест')`,
          [row.id],
        )
      },
      () => review(staff.data, stat.id),
    )
    assert.match(state.error ?? '', /уже изменили/)
    assert.deepEqual(
      (await versions(row.id)).map((v) => v.status),
      ['pending', 'pending'],
    )
  })

  it('решает двое: второй видит, что уже проверили', async () => {
    const { stat } = await entered()
    succeeded(await review(staff.data, stat.id))
    const late = await changesNothing(() =>
      review(staff.admin, stat.id, { decision: 'returned', comment: 'нет' }),
    )
    assert.match(late.error ?? '', /уже изменили или проверили/)
  })

  it('число в факте поменяли в обход версии — подтвердить нельзя', async () => {
    const { row, stat } = await entered()
    await getDb()
      .update(bookingFacts)
      .set({ impressions: 9 })
      .where(eq(bookingFacts.bookingId, row.id))
    assert.ok((await changesNothing(() => review(staff.data, stat.id))).error)
    assert.equal((await versions(row.id))[0].status, 'pending')
  })

  it('чужие показы менеджер не вносит', async () => {
    const { own, row } = await post()
    await assign(own, null)
    const state = await changesNothing(() => write(staff.manager, row.id))
    assert.match(state.error ?? '', /не ваш клиент/)
  })

  it('мусор вместо версии — отказ, а не сбой', async () => {
    assert.ok((await review(staff.data, 'нет')).error)
    assert.ok((await review(staff.data, crypto.randomUUID())).error)
  })
})

describe('что видит клиент', () => {
  it('в кабинете числа нет, пока его не проверили', async () => {
    const { own, row, stat } = await entered()
    const hidden = async () => {
      const mine = await seenBy(own.user, row.id)
      const fact: BookingFact | null = mine.fact
      assert.equal(fact?.impressions, null)
      assert.equal(fact?.unverified, true)
      const json = JSON.stringify(mine)
      assert.ok(!/1234567|статистика канала|не тот пост/.test(json), json)
    }
    await hidden()
    succeeded(
      await review(staff.data, stat.id, {
        decision: 'returned',
        comment: 'не тот пост',
      }),
    )
    await hidden()
    // Сотруднику видно всё.
    const inside = await seenBy(staff.data, row.id)
    assert.equal(inside.fact?.impressions, 1_234_567)
    assert.deepEqual(
      [
        inside.stat?.status,
        inside.stats[0].reviewComment,
        inside.stats[0].mine,
      ],
      ['returned', 'не тот пост', false],
    )
    assert.equal((await seenBy(staff.manager, row.id)).stats[0].mine, true)

    succeeded(await write(staff.manager, row.id))
    succeeded(await review(staff.data, (await versions(row.id))[1].id))
    const shown = await seenBy(own.user, row.id)
    assert.equal(shown.fact?.impressions, 1_234_567)
    assert.deepEqual([shown.stat, shown.stats], [null, []])
  })

  it('скриншот с непроверенным числом клиенту не открыть', async () => {
    const { own, row } = await post()
    const path = `facts/${row.id}.png`
    const shot = {
      screenshot: JSON.stringify({ ...file(), pathname: path }),
    }
    // Показов нет — скриншот просто подтверждает выход.
    succeeded(await write(staff.manager, row.id, { ...shot, impressions: '' }))
    assert.equal(await openFile(own.user, path), 200)
    succeeded(await write(staff.manager, row.id, shot))
    assert.equal(await openFile(own.user, path), 403)
    assert.equal(await openFile(staff.data, path), 200)
    assert.equal((await seenBy(own.user, row.id)).fact?.screenshot, null)
    const before = await report(own.contract.id)
    assert.equal(before.data.publications[0].screenshot, null)

    succeeded(await review(staff.data, (await versions(row.id))[0].id))
    assert.equal(await openFile(own.user, path), 200)
    const after = await report(own.contract.id)
    assert.equal(after.data.publications[0].screenshot?.pathname, path)
    // Исправили число — снова закрыт.
    succeeded(await write(staff.manager, row.id, { ...shot, impressions: '8' }))
    assert.equal(await openFile(own.user, path), 403)
  })

  it('карточка: клиенту о проверке ни слова, сотруднику — всё', async () => {
    const { own, row, stat } = await entered()
    const card = async (who: Person) => {
      const slot = await seenBy(who, row.id)
      const children = React.createElement(
        ToastProvider,
        null,
        React.createElement(StatBlock, { slot }),
      )
      const session = { user: { ...who, isAgency: false }, children }
      return renderToStaticMarkup(React.createElement(SessionProvider, session))
    }
    assert.match(await card(staff.data), /Подтвердить показы.*Вернуть/)
    assert.match(await card(staff.manager), /На проверке/)
    assert.doesNotMatch(await card(staff.manager), /Подтвердить показы/)
    assert.equal(await card(own.user), '')
    succeeded(await review(staff.data, stat.id))
    assert.equal(await card(own.user), '')
    assert.match(await card(staff.data), /Проверены/)
  })

  it('агентству — так же', async () => {
    const media = await brand('agency')
    const client = await brand()
    const row = await single(client, (await format()).id, {
      date: out,
      contractId: media.contract.id,
      status: 'active',
    })
    succeeded(await write(staff.manager, row.id))
    assert.ok(
      !JSON.stringify(await seenBy(media.user, row.id)).includes('1234567'),
    )
  })

  it('отчёт: на проверке — без числа и промежуточный, проверено — с числом', async () => {
    const { own, row, stat } = await entered()
    const first = await report(own.contract.id)
    assert.match(first.message, /показами на проверке: 1/)
    assert.ok(!JSON.stringify(first.data).includes('1234567'))
    assert.deepEqual(
      [
        first.data.publications[0].impressions,
        first.data.publications[0].unverified,
        first.data.totals.impressions,
        first.data.totals.noImpressions,
        first.data.final,
      ],
      [null, true, 0, 0, false],
    )

    succeeded(await review(staff.data, stat.id))
    const second = await report(own.contract.id)
    assert.equal(second.message, 'Отчёт создан')
    assert.deepEqual(
      [second.data.publications[0].impressions, second.data.final],
      [1_234_567, true],
    )

    // Число исправили: новый отчёт его ждёт, прежний не изменился.
    succeeded(await write(staff.manager, row.id, { impressions: '42' }))
    const third = await report(own.contract.id)
    assert.deepEqual(
      [third.data.publications[0].impressions, third.data.final],
      [null, false],
    )
    const [, kept] = await getDb()
      .select()
      .from(clientReports)
      .where(eq(clientReports.contractId, own.contract.id))
      .orderBy(clientReports.version)
    assert.deepEqual(kept.data, second.data)
  })

  it('менеджеру данных суммы и договор не видны', async () => {
    const { row } = await entered()
    const seen = await seenBy(staff.data, row.id)
    assert.deepEqual(
      [seen.moneyHidden, seen.amount, seen.contractId],
      [true, '0', null],
    )
    const { rows } = await as(staff.data, () => listFacts({ page: 1 }))
    assert.ok(rows.length && rows.every((r) => r.moneyHidden))
  })

  it('стыковка отбирает по проверке показов', async () => {
    const { row, stat } = await entered()
    const found = async (stat: 'pending' | 'approved') =>
      (await as(staff.data, () => factsForReport({ stat }))).rows.some(
        (r) => r.id === row.id,
      )
    assert.deepEqual(
      [await found('pending'), await found('approved')],
      [true, false],
    )
    succeeded(await review(staff.data, stat.id))
    assert.deepEqual(
      [await found('pending'), await found('approved')],
      [false, true],
    )
  })
})
