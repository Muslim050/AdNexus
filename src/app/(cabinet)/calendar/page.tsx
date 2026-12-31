import { Suspense } from 'react'
import type { Metadata } from 'next'
import { BannerCalendar } from '@/components/calendar/BannerCalendar'
import { CalendarView } from '@/components/calendar/CalendarView'
import {
  BANNERS_VIEW,
  CALENDAR_VIEWS,
  FEED_MAX_PAGES,
  type ListPeriod,
} from '@/components/calendar/types'
import { PageHeader } from '@/components/PageHeader'
import { Loader } from '@/components/ui/Loader'
import { placeable } from '@/lib/agencies'
import { requireRight, requireSection } from '@/lib/auth'
import { advertiserOptions } from '@/lib/data/advertisers'
import { bannerSales } from '@/lib/data/banners'
import {
  bookingsBetween,
  feedBookings,
  managerOptions,
  listedBookings,
} from '@/lib/data/bookings'
import { blocksBetween } from '@/lib/data/channels'
import { contractOptions } from '@/lib/data/contracts'
import { formatOptions } from '@/lib/data/formats'
import { slotDay } from '@/lib/data/slots'
import {
  addDays,
  isIsoDate,
  monthWeeks,
  startOfWeek,
  todayTashkent,
} from '@/lib/week'
import { can, isBooker, isStaffRole } from '@/lib/roles'
import { chosenPlace, placesOf } from '@/lib/slots'
import { NewOrderAction } from '../orders/NewOrderAction'

export const metadata: Metadata = { title: 'Календарь' }

/**
 * Режим и дата задаются адресом: /calendar?view=week&d=2026-11-19 — неделя,
 * view=day — день, view=month — месяц; без view — «Слоты»: время одной площадки
 * на день, её выбирает format=<id>. Период списка справа — отдельно:
 * list=day|week и from=2026-11-19; без list — все публикации лентой, up и
 * down — сколько её порций загружено до сегодня и после. view=banners —
 * занятость мест баннеров за месяц, только сотрудникам.
 */
export default function Page({ searchParams }: PageProps<'/calendar'>) {
  return (
    <>
      <Suspense fallback={<Header />}>
        <AskedHeader searchParams={searchParams} />
      </Suspense>
      <Suspense fallback={<Loader />}>
        <Calendar searchParams={searchParams} />
      </Suspense>
    </>
  )
}

const Header = ({ banners = false }) =>
  banners ? (
    <PageHeader
      title="Календарь баннеров"
      subtitle="Занятость мест и показы по факту."
    />
  ) : (
    <PageHeader
      title="Рекламный календарь"
      subtitle="Доступность, занятость и дедлайн"
    >
      <Suspense>
        <NewOrderAction />
      </Suspense>
    </PageHeader>
  )

async function AskedHeader({
  searchParams,
}: Pick<PageProps<'/calendar'>, 'searchParams'>) {
  const { view } = await searchParams
  return <Header banners={view === BANNERS_VIEW} />
}

const feedPages = (raw: string | string[] | undefined) =>
  Math.min(Math.max(Math.trunc(Number(raw)) || 1, 1), FEED_MAX_PAGES)

/** Баннеры месяца, в котором лежит день. */
function monthSales(anchor: string) {
  const days = monthDays(anchor)
  return bannerSales(days[0], days[days.length - 1])
}

const monthDays = (anchor: string) =>
  monthWeeks(anchor)
    .flat()
    .filter((day) => day.slice(0, 7) === anchor.slice(0, 7))

/** Прямая ссылка рекламодателя сюда не ведёт: занятость — внутренние числа. */
async function Banners({ asked }: { asked: string | string[] | undefined }) {
  const user = await requireRight('banners.read')
  const today = todayTashkent()
  const anchor = isIsoDate(asked) ? asked : today
  return (
    <BannerCalendar
      anchor={anchor}
      today={today}
      days={monthDays(anchor)}
      places={await monthSales(anchor)}
      canSetUp={can(user, 'banners.write')}
    />
  )
}

async function Calendar({
  searchParams,
}: Pick<PageProps<'/calendar'>, 'searchParams'>) {
  const user = await requireSection('/calendar')
  const {
    d,
    view: rawView,
    list,
    from: rawFrom,
    up,
    down,
    format: rawFormat,
  } = await searchParams
  if (rawView === BANNERS_VIEW) return <Banners asked={d} />
  const view = CALENDAR_VIEWS.find((v) => v === rawView) ?? 'slots'
  const today = todayTashkent()
  const anchor = isIsoDate(d) ? d : today
  const weekStart = startOfWeek(anchor)
  const canManage = can(user, 'bookings.status')
  const canBook = isBooker(user)
  const people = () =>
    Promise.all([
      canManage ? managerOptions() : Promise.resolve([]),
      canBook ? advertiserOptions() : Promise.resolve([]),
      canBook ? contractOptions() : Promise.resolve([]),
    ])

  if (view === 'slots') {
    const byFormat = async () => {
      const formats = await formatOptions()
      const places = placesOf(formats, !isStaffRole(user.role))
      const chosen = chosenPlace(places, rawFormat)
      const day = chosen
        ? await slotDay(chosen.format, anchor)
        : { slots: [], checks: {} }
      return { formats, places, chosen, ...day }
    }
    const [
      { formats, places, chosen, slots, checks },
      volume,
      [managers, advertisers, contracts],
    ] = await Promise.all([
      byFormat(),
      can(user, 'banners.read') ? monthSales(anchor) : null,
      people(),
    ])
    return (
      <CalendarView
        view={view}
        board={{ places, chosen, checks, now: new Date().toISOString() }}
        volume={volume}
        anchor={anchor}
        weekStart={weekStart}
        today={today}
        slots={slots.map((s) => ({ ...s, createdAt: undefined }))}
        blocks={[]}
        period={{ mode: 'all', from: today, up: 1, down: 1 }}
        listed={[]}
        moreBefore={false}
        moreAfter={false}
        formats={formats}
        managers={managers}
        advertisers={placeable(advertisers, contracts)}
        contracts={contracts}
        role={user.role}
        currentUserId={user.id}
      />
    )
  }

  const [from, to] = {
    day: () => [anchor, anchor],
    week: () => [weekStart, addDays(weekStart, 6)],
    // Сетка целиком: с хвостами соседних месяцев.
    month: () => [monthWeeks(anchor)[0][0], monthWeeks(anchor).at(-1)![6]],
  }[view]()

  const listFrom = isIsoDate(rawFrom) ? rawFrom : today
  const listMode = list === 'day' || list === 'week' ? list : 'all'
  const period: ListPeriod = {
    mode: listMode,
    from: { day: listFrom, week: startOfWeek(listFrom), all: today }[listMode],
    up: feedPages(up),
    down: feedPages(down),
  }

  const [slots, blocks, listed, formats, [managers, advertisers, contracts]] =
    await Promise.all([
      bookingsBetween(from, to),
      blocksBetween(from, to),
      period.mode === 'all'
        ? feedBookings(today, period.up, period.down)
        : listedBookings(
            period.from,
            period.mode === 'week' ? addDays(period.from, 6) : period.from,
          ),
      formatOptions(),
      people(),
    ])

  return (
    <CalendarView
      view={view}
      board={null}
      volume={null}
      anchor={anchor}
      weekStart={weekStart}
      today={today}
      slots={slots.map((s) => ({ ...s, createdAt: undefined }))}
      blocks={blocks}
      period={period}
      listed={listed.rows}
      moreBefore={listed.moreBefore}
      moreAfter={listed.moreAfter}
      formats={formats}
      managers={managers}
      advertisers={placeable(advertisers, contracts)}
      contracts={contracts}
      role={user.role}
      currentUserId={user.id}
    />
  )
}
