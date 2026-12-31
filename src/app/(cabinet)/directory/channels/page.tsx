import { Suspense } from 'react'
import type { Metadata } from 'next'
import { RadioTower } from 'lucide-react'
import { PageHeader } from '@/components/PageHeader'
import {
  ChannelActions,
  ChannelBlocks,
} from '@/components/directory/ChannelActions'
import { Stat } from '@/components/directory/Stat'
import { EmptyState } from '@/components/ui/EmptyState'
import { Loader } from '@/components/ui/Loader'
import { SubTabs } from '@/components/ui/SubTabs'
import { requireSection } from '@/lib/auth'
import { listChannels } from '@/lib/data/channels'
import { can } from '@/lib/roles'
import { todayTashkent } from '@/lib/week'
import { DIRECTORY_TABS } from '../tabs'

export const metadata: Metadata = { title: 'Каналы' }

export default function Page() {
  return (
    <>
      <PageHeader
        title="Каталог и цены"
        subtitle="Каналы публикаций: лимит в день, интервал и закрытые дни."
      />
      <SubTabs tabs={DIRECTORY_TABS} />
      <Suspense fallback={<Loader />}>
        <Channels />
      </Suspense>
    </>
  )
}

async function Channels() {
  const user = await requireSection('/directory')
  const channels = await listChannels()
  const canManage = can(user, 'channels.write')
  const today = todayTashkent()
  if (channels.length === 0) {
    return (
      <EmptyState
        icon={RadioTower}
        title="Каналов пока нет"
        description="Канал указывают в формате публикации — здесь он появится сам."
      />
    )
  }
  return (
    <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
      {channels.map((c) => (
        <article
          key={c.channel}
          className="flex flex-col gap-4 rounded-xl border border-line bg-surface p-4"
        >
          <div>
            <h3 className="font-display text-[17px] font-bold leading-snug text-ink [overflow-wrap:anywhere]">
              {c.channel}
            </h3>
            <p className="mt-1 text-xs text-ink-muted [overflow-wrap:anywhere]">
              {c.formats.map((f) => f.name).join(', ') ||
                'Форматов с этим каналом не осталось'}
            </p>
          </div>
          <dl className="grid grid-cols-2 gap-px rounded-xl overflow-hidden border border-line bg-line">
            <Stat
              label="В день"
              value={c.dailyLimit ? `до ${c.dailyLimit}` : 'Без лимита'}
            />
            <Stat
              label="Интервал"
              value={c.minInterval ? `от ${c.minInterval} мин` : 'Любой'}
            />
          </dl>
          <div className="mb-auto">
            <ChannelBlocks
              channel={c.channel}
              blocks={c.blocks}
              canManage={canManage}
            />
          </div>
          {canManage && c.formats.length > 0 && (
            <ChannelActions channel={c} today={today} />
          )}
        </article>
      ))}
    </div>
  )
}
