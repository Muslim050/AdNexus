import { Suspense } from 'react'
import type { Metadata } from 'next'
import { PanelsTopLeft } from 'lucide-react'
import { PageHeader } from '@/components/PageHeader'
import {
  EditPool,
  NewPool,
  PoolCapacity,
} from '@/components/directory/BannerActions'
import { Stat } from '@/components/directory/Stat'
import { Badge } from '@/components/ui/Badge'
import { EmptyState } from '@/components/ui/EmptyState'
import { Loader } from '@/components/ui/Loader'
import { SubTabs } from '@/components/ui/SubTabs'
import { requireSection } from '@/lib/auth'
import { MEASURE, poolName } from '@/lib/banners'
import { bannerFormats, listPools } from '@/lib/data/banners'
import { can } from '@/lib/roles'
import { todayTashkent } from '@/lib/week'
import { DIRECTORY_TABS } from '../tabs'

export const metadata: Metadata = { title: 'Баннеры' }

export default function Page() {
  return (
    <>
      <PageHeader
        title="Каталог и цены"
        subtitle="Места баннеров: продукты, ёмкость по периодам и остаток показов."
      />
      <SubTabs tabs={DIRECTORY_TABS} />
      <Suspense fallback={<Loader />}>
        <Pools />
      </Suspense>
    </>
  )
}

async function Pools() {
  const user = await requireSection('/directory')
  const [pools, formats] = await Promise.all([listPools(), bannerFormats()])
  const canManage = can(user, 'banners.write')
  const today = todayTashkent()
  const create = canManage && <NewPool formats={formats} />
  if (pools.length === 0) {
    return (
      <EmptyState
        icon={PanelsTopLeft}
        title="Мест для баннеров пока нет"
        description="Без места и его ёмкости баннер не продать. Места заводит директор или администратор."
        action={create}
      />
    )
  }
  return (
    <>
      {create && <div className="mb-5 flex justify-end">{create}</div>}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
        {pools.map((p) => (
          <article
            key={p.id}
            className="flex flex-col gap-4 rounded-xl border border-line bg-surface p-4"
          >
            <div className="flex items-start justify-between gap-3">
              <h3 className="min-w-0 font-display text-[17px] font-bold leading-snug text-ink [overflow-wrap:anywhere]">
                {poolName(p)}
              </h3>
              {!p.isActive && <Badge tone="muted">Отключено</Badge>}
            </div>
            <dl className="grid grid-cols-1 gap-px rounded-xl overflow-hidden border border-line bg-line">
              <Stat
                label="Продукты"
                value={
                  formats
                    .filter((f) => p.formatIds.includes(f.id))
                    .map((f) => `${f.name} (${MEASURE[f.banner]})`)
                    .join(', ') || 'Не выбраны — продать здесь нечего'
                }
              />
              <Stat label="Доля видимых" value={`${p.viewability} %`} />
            </dl>
            <div className="mb-auto">
              <PoolCapacity pool={p} today={today} canManage={canManage} />
            </div>
            {canManage && (
              <div className="flex justify-end border-t border-line pt-3">
                <EditPool pool={p} formats={formats} />
              </div>
            )}
          </article>
        ))}
      </div>
    </>
  )
}
