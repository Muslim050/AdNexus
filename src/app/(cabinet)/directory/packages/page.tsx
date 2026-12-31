import { Suspense } from 'react'
import type { Metadata } from 'next'
import { Package } from 'lucide-react'
import { PageHeader } from '@/components/PageHeader'
import { Stat } from '@/components/directory/Stat'
import { OrderLink } from '@/components/orders/NewOrderLink'
import { EditPackage, NewPackage } from '@/components/forms/NewPackage'
import { PriceHistory } from '@/components/forms/PriceFields'
import { Badge } from '@/components/ui/Badge'
import { EmptyState } from '@/components/ui/EmptyState'
import { Loader } from '@/components/ui/Loader'
import { SubTabs } from '@/components/ui/SubTabs'
import { requireSection } from '@/lib/auth'
import { listFormats } from '@/lib/data/formats'
import { listPackages, type PackageRow } from '@/lib/data/packages'
import { formatDay } from '@/lib/dates'
import { solidSum } from '@/lib/forms'
import { pickHref } from '@/lib/orderLinks'
import { unitCount } from '@/lib/packages'
import { packageValue, priceOutlook } from '@/lib/pricing'
import { can } from '@/lib/roles'
import { todayTashkent } from '@/lib/week'
import { DIRECTORY_TABS } from '../tabs'

export const metadata: Metadata = { title: 'Пакеты' }

export default function Page() {
  return (
    <>
      <PageHeader
        title="Каталог и цены"
        subtitle="Пакеты прайса: состав, цена и выгода против позиций по отдельности."
      >
        <Suspense>
          <CreateAction />
        </Suspense>
      </PageHeader>
      <SubTabs tabs={DIRECTORY_TABS} />
      <Suspense fallback={<Loader />}>
        <Packages />
      </Suspense>
    </>
  )
}

async function load() {
  const user = await requireSection('/directory')
  const [packages, formats] = await Promise.all([listPackages(), listFormats()])
  const shared = {
    today: todayTashkent(),
    formats: formats.map(({ id, name, unit, color, isActive }) => ({
      id,
      name,
      unit,
      color,
      isActive,
    })),
  }
  const canManage = can(user, 'catalog.write')
  return {
    packages,
    shared,
    canManage,
    canOrder: can(user, 'orders.write'),
    create: canManage && <NewPackage {...shared} />,
  }
}

async function CreateAction() {
  const { packages, create } = await load()
  return packages.length > 0 && create
}

async function Packages() {
  const { packages, shared, canManage, canOrder, create } = await load()
  if (packages.length === 0) {
    return (
      <EmptyState
        icon={Package}
        title="Пакетов пока нет"
        description="Пакет — несколько позиций прайса по одной цене."
        action={create}
      />
    )
  }
  return (
    <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
      {packages.map((pkg) => {
        const pick = canOrder && pickHref({ kind: 'package', pkg })
        return (
          <article
            key={pkg.id}
            className="flex flex-col gap-4 rounded-xl border border-line bg-surface p-4"
          >
            <PackageCard pkg={pkg} today={shared.today} />
            {(canManage || pick) && (
              <div className="flex justify-end gap-1 border-t border-line pt-3">
                {canManage && (
                  <EditPackage
                    {...shared}
                    pkg={{
                      id: pkg.id,
                      version: pkg.updatedAt.toISOString(),
                      name: pkg.name,
                      description: pkg.description,
                      items: pkg.items.map((i) => ({
                        formatId: i.format.id,
                        quantity: i.quantity,
                        note: i.note,
                      })),
                      prices: pkg.prices,
                      isActive: pkg.isActive,
                    }}
                  />
                )}
                {pick && (
                  <OrderLink href={pick} label={`Выбрать: ${pkg.name}`}>
                    Выбрать
                  </OrderLink>
                )}
              </div>
            )}
          </article>
        )
      })}
    </div>
  )
}

function PackageCard({ pkg, today }: { pkg: PackageRow; today: string }) {
  const { now, next, date } = priceOutlook(pkg.prices, today)
  const nextText =
    next && `с ${formatDay(next.validFrom)} — ${solidSum(next.price)}`
  const { separately, missing, benefit } = packageValue(
    pkg.prices,
    pkg.items.map((i) => ({ ...i, name: i.format.name })),
    date,
  )
  const onDate = date === today ? '' : `на ${formatDay(date)}`

  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="break-words font-display text-[17px] font-bold leading-snug text-ink">
            {pkg.name}
          </h3>
          {pkg.sku && <p className="mt-1 text-xs text-ink-muted">{pkg.sku}</p>}
        </div>
        {!pkg.isActive && <Badge tone="muted">Отключён</Badge>}
      </div>

      <div>
        <p className="eyebrow mb-1.5 text-ink-muted">Состав</p>
        <ul className="divide-y divide-line border-y border-line">
          {pkg.items.map((i) => (
            <li key={i.id} className="flex gap-2.5 py-2 text-sm">
              <span
                className="mt-1 h-3 w-3 shrink-0"
                style={{ background: i.format.color }}
                aria-hidden="true"
              />
              <span className="min-w-0">
                <span className="block break-words font-semibold leading-snug text-ink">
                  {i.format.name}
                </span>
                <span className="block break-words text-xs text-ink-muted tnum">
                  {[
                    unitCount(i.quantity, i.format.unit),
                    i.note,
                    !i.format.isActive && 'позиция отключена',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </div>

      {pkg.description && (
        <p className="whitespace-pre-line break-words text-sm leading-relaxed text-ink-soft">
          {pkg.description}
        </p>
      )}

      <dl className="mt-auto grid grid-cols-2 gap-px rounded-xl overflow-hidden border border-line bg-line">
        <Stat
          label="Цена пакета"
          value={now !== null ? solidSum(now) : (nextText ?? 'Цена не задана')}
          note={(now !== null && nextText) || undefined}
          wide
        />
        <Stat
          label={missing.length ? 'По отдельности, неполная' : 'По отдельности'}
          value={separately ? solidSum(separately) : '—'}
          note={onDate}
        />
        <Stat
          label={benefit !== null && benefit < 0 ? 'Дороже на' : 'Выгода'}
          value={
            benefit === null ? 'Не посчитать' : solidSum(Math.abs(benefit))
          }
        />
      </dl>
      {missing.length > 0 && (
        <p className="-mt-2 text-xs leading-relaxed text-warning">
          Нет цены на {formatDay(date)}: {missing.join(', ')}. В сумму по
          отдельности не вошли.
        </p>
      )}

      {pkg.prices.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer py-1 font-semibold text-ink-soft hover:text-ink focus-ring">
            История цен · {pkg.prices.length}
          </summary>
          <div className="mt-2">
            <PriceHistory prices={pkg.prices} />
          </div>
        </details>
      )}
    </>
  )
}
