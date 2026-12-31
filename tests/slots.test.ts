import assert from 'node:assert/strict'
import { it } from 'node:test'
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime'
import { SearchParamsContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime'
import * as React from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { SlotsView } from '@/components/calendar/SlotsView'
import { SessionProvider } from '@/components/session/SessionProvider'
import { getDb } from '@/db'
import { channelBlocks, channelRules } from '@/db/schema'
import { getCurrentUser } from '@/lib/auth'
import { formatOptions } from '@/lib/data/formats'
import { slotDay } from '@/lib/data/slots'
import { isStaffRole } from '@/lib/roles'
import { chosenPlace, placesOf } from '@/lib/slots'
import { startOfWeek } from '@/lib/week'
import {
  agency,
  as,
  brand,
  day,
  format,
  person,
  setupStand,
  single,
} from './db/stand'

/* «Слоты» календаря: день площадки с сервера и экран, который его показывает. */

// .jsx tsx собирает по-старому: им нужен React в глобальной области.
Object.assign(globalThis, { React })

type Who = Awaited<ReturnType<typeof person>>
let manager: Who
let viewer: Who
let own: Awaited<ReturnType<typeof brand>>
let other: Awaited<ReturnType<typeof brand>>
let post: Awaited<ReturnType<typeof format>>
let reel: Awaited<ReturnType<typeof format>>
let article: Awaited<ReturnType<typeof format>>
setupStand(async () => {
  manager = await person('manager')
  viewer = await person('viewer')
  own = await brand()
  other = await brand()
  post = await format({ channel: 'Канал' })
  reel = await format({ channel: 'Канал' })
  article = await format()
  await getDb().insert(channelRules).values({
    channel: 'Канал',
    dailyLimit: 2,
    minInterval: 60,
    updatedBy: 'тест',
  })
  await getDb()
    .insert(channelBlocks)
    .values({
      channel: 'Канал',
      startDate: day(5),
      endDate: day(5),
      reason: 'секретная причина',
      createdBy: 'тест',
    })
  // День 0: чужая бронь другого формата канала, вне обычного времени.
  await single(other, reel.id, {
    channel: 'Канал',
    date: day(0),
    time: '10:25',
    campaignName: 'Чужая тайна',
  })
  // День 1: лимит выбран.
  for (const time of ['10:00', '20:00']) {
    await single(own, post.id, { channel: 'Канал', date: day(1), time })
  }
  await single(other, article.id, { date: day(0), time: '12:00' })
})

const dayOf = (
  who: Who,
  f: { id: string; channel: string | null },
  n: number,
) => as(who, () => slotDay(f, day(n)))
const taken = (d: Awaited<ReturnType<typeof slotDay>>) =>
  d.slots.map((s) => s.time)

it('канал занят любым своим форматом, соседние площадки — нет', async () => {
  assert.deepEqual(taken(await dayOf(manager, post, 0)), ['10:25'])
  assert.deepEqual(taken(await dayOf(manager, article, 0)), ['12:00'])
  assert.deepEqual((await dayOf(manager, article, 0)).checks, {})
})

it('сотруднику: интервал и лимит — с числами, закрытый день — отказ', async () => {
  const near = (await dayOf(manager, post, 0)).checks
  // 10:00 ближе часа к 10:25; само по себе время друг другу не мешает.
  assert.deepEqual(Object.keys(near), ['10:00'])
  assert.equal(near['10:00'].blocked, false)
  assert.match(near['10:00'].text, /25 мин .* при интервале 60 мин/)

  const full = (await dayOf(manager, post, 1)).checks
  assert.deepEqual(Object.keys(full), [
    '09:00',
    '12:00',
    '14:00',
    '16:00',
    '18:00',
  ])
  assert.match(full['14:00'].text, /3-я публикация за день при лимите 2/)

  const closed = (await dayOf(manager, post, 5)).checks
  assert.equal(Object.keys(closed).length, 7)
  assert.ok(Object.values(closed).every((c) => c.blocked))
  assert.match(closed['09:00'].text, /секретная причина/)
})

it('рекламодателю: чужое скрыто, правила — отказ без чисел и причин', async () => {
  const found = await dayOf(own.user, post, 0)
  assert.equal(found.slots[0].masked, true)
  const closed = await dayOf(own.user, post, 5)
  const full = await dayOf(own.user, post, 1)
  const seen = JSON.stringify([found, closed, full.checks])
  for (const secret of [other.name, 'Чужая тайна', 'секретная', 'лимит']) {
    assert.ok(!seen.includes(secret), secret)
  }
  // Числа правил: 25 минут при 60, третья при двух.
  for (const { checks } of [found, closed, full]) {
    for (const { text } of Object.values(checks))
      assert.doesNotMatch(text, /\d/)
  }
  assert.equal(found.checks['10:00'].blocked, true)
  assert.equal(full.checks['14:00'].blocked, true)
})

/** Карточки экрана: время, статус и куда ведёт «Выбрать». */
async function cards(
  who: Who,
  f: { id: string; channel: string | null },
  n: number,
  now = new Date(),
) {
  const page = await as(who, async () => {
    const user = await getCurrentUser()
    const places = placesOf(await formatOptions(), !isStaffRole(who.role))
    const { slots, checks } = await slotDay(f, day(n))
    const view = createElement(SlotsView, {
      board: {
        places,
        chosen: chosenPlace(places, f.id),
        checks,
        now: now.toISOString(),
      },
      day: day(n),
      weekStart: startOfWeek(day(n)),
      today: day(-30),
      slots,
      ownBrand: !isStaffRole(who.role),
      canCreate: true,
      createHint: '',
      onBook: () => {},
      onOpen: () => {},
    })
    const session = { user, children: view }
    const router = {} as NonNullable<React.ContextType<typeof AppRouterContext>>
    return renderToStaticMarkup(
      createElement(
        AppRouterContext.Provider,
        { value: router },
        createElement(
          SearchParamsContext.Provider,
          { value: new URLSearchParams() },
          createElement(SessionProvider, session),
        ),
      ),
    )
  })
  return Object.fromEntries(
    [...page.matchAll(/<li data-state="(\w+)".*?<\/li>/g)].map(
      ([html, state]) => [
        html.match(/<h3[^>]*>([^<]*)/)![1],
        {
          state,
          picks: html.includes('Выбрать'),
          opens: html.includes('Открыть'),
          href: html.match(/href="([^"]*)"/)?.[1].replaceAll('&amp;', '&'),
          text: html.replace(/<[^>]*>/g, ' '),
        },
      ],
    ),
  )
}

it('экран менеджера: «Выбрать» ведёт в заказ с форматом, датой и временем', async () => {
  const shown = await cards(manager, post, 0)
  assert.equal(shown['14:00'].state, 'free')
  const to = new URL(shown['14:00'].href!, 'http://x')
  assert.equal(to.pathname, '/orders/new')
  assert.deepEqual(Object.fromEntries(to.searchParams), {
    product: `format:${post.id}`,
    date: day(0),
    time: '14:00',
  })
  assert.deepEqual([shown['10:00'].state, shown['10:00'].picks], ['over', true])
  assert.deepEqual(
    [shown['10:25'].state, shown['10:25'].picks, shown['10:25'].opens],
    ['busy', false, true],
  )
  const closed = await cards(manager, post, 5)
  assert.deepEqual(
    [closed['14:00'].state, closed['14:00'].picks],
    ['blocked', false],
  )
})

it('экран рекламодателя: чужая бронь не открывается, после дедлайна — к менеджеру', async () => {
  const shown = await cards(own.user, post, 0)
  assert.deepEqual(
    [shown['10:25'].state, shown['10:25'].opens],
    ['busy', false],
  )
  assert.deepEqual(
    [shown['14:00'].picks, shown['14:00'].href],
    [true, undefined],
  )
  assert.equal(shown['10:00'].picks, false)

  const soon = new Date(`${day(0)}T12:00:00+05:00`)
  const late = (await cards(own.user, post, 0, soon))['14:00']
  assert.deepEqual([late.state, late.picks], ['late', false])
  assert.match(late.text, /оформит менеджер/)
  assert.equal((await cards(manager, post, 0, soon))['14:00'].picks, true)
})

it('агентство и наблюдатель только смотрят', async () => {
  const media = await cards((await agency()).user, post, 0)
  assert.ok(Object.values(media).every((c) => !c.picks && !c.opens))
  const shown = await cards(viewer, post, 0)
  assert.equal(shown['10:25'].opens, true)
  assert.ok(Object.values(shown).every((c) => !c.picks))
})
