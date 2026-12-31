import { Suspense } from 'react'
import type { Metadata } from 'next'
import { PageHeader } from '@/components/PageHeader'
import { TodayView } from '@/components/today/TodayView'
import { Loader } from '@/components/ui/Loader'
import { placeable } from '@/lib/agencies'
import { requireSection } from '@/lib/auth'
import { advertiserOptions } from '@/lib/data/advertisers'
import { managerOptions } from '@/lib/data/bookings'
import { contractOptions } from '@/lib/data/contracts'
import { formatOptions } from '@/lib/data/formats'
import { ordersMoney } from '@/lib/data/plans'
import { workday } from '@/lib/data/today'
import { can, grantOf } from '@/lib/roles'
import { TIME_ZONE, humanDate, todayTashkent } from '@/lib/week'
import { NewOrderAction } from '../orders/NewOrderAction'

export const metadata: Metadata = { title: 'Главная' }

export default function Page() {
  return (
    <>
      <PageHeader
        title="Рабочий день"
        // Дата известна только на запросе, заголовок готов сразу.
        subtitle={
          <Suspense fallback={'\u00a0'}>
            <TodayLine />
          </Suspense>
        }
      >
        <Suspense>
          <NewOrderAction />
        </Suspense>
      </PageHeader>
      <Suspense fallback={<Loader />}>
        <Today />
      </Suspense>
    </>
  )
}

async function TodayLine() {
  await requireSection('/today')
  return `${humanDate(todayTashkent())} · ${TIME_ZONE}`
}

async function Today() {
  const user = await requireSection('/today')
  const canManage = can(user, 'bookings.write')
  const [{ today, rows }, formats, managers, advertisers, contracts, money] =
    await Promise.all([
      workday(),
      formatOptions(),
      canManage ? managerOptions() : Promise.resolve([]),
      canManage ? advertiserOptions() : Promise.resolve([]),
      canManage ? contractOptions() : Promise.resolve([]),
      // Выручка всех клиентов — тем, кто за неё отвечает.
      grantOf(user.role, 'orders.write') === 'all' ? ordersMoney() : null,
    ])

  return (
    <TodayView
      today={today}
      rows={rows}
      formats={formats}
      managers={managers}
      advertisers={placeable(advertisers, contracts)}
      contracts={contracts}
      money={money}
      role={user.role}
      currentUserId={user.id}
    />
  )
}
