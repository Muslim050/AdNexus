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
import { workday } from '@/lib/data/today'
import { can } from '@/lib/roles'

export const metadata: Metadata = { title: 'Рабочий день' }

export default function Page() {
  return (
    <>
      <PageHeader
        title="Рабочий день"
        subtitle="Публикации на сегодня и то, что нужно сделать до выхода."
      />
      <Suspense fallback={<Loader />}>
        <Today />
      </Suspense>
    </>
  )
}

async function Today() {
  const user = await requireSection('/today')
  const canManage = can(user, 'bookings.write')
  const [{ today, rows }, formats, managers, advertisers, contracts] =
    await Promise.all([
      workday(),
      formatOptions(),
      canManage ? managerOptions() : Promise.resolve([]),
      canManage ? advertiserOptions() : Promise.resolve([]),
      canManage ? contractOptions() : Promise.resolve([]),
    ])

  return (
    <TodayView
      today={today}
      rows={rows}
      formats={formats}
      managers={managers}
      advertisers={placeable(advertisers, contracts)}
      contracts={contracts}
      role={user.role}
      currentUserId={user.id}
    />
  )
}
