import { Suspense } from 'react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { BookOpen, Check } from 'lucide-react'
import { PageHeader } from '@/components/PageHeader'
import { FormatMedia } from '@/components/directory/FormatMedia'
import { EditFormat, NewFormat } from '@/components/forms/NewFormat'
import { PriceHistory } from '@/components/forms/PriceFields'
import { Badge } from '@/components/ui/Badge'
import { EmptyState } from '@/components/ui/EmptyState'
import { Loader } from '@/components/ui/Loader'
import { Stat } from '@/components/directory/Stat'
import { OrderLink } from '@/components/orders/NewOrderLink'
import { SubTabs } from '@/components/ui/SubTabs'
import { requireSection } from '@/lib/auth'
import { cn } from '@/lib/cn'
import { listFormats } from '@/lib/data/formats'
import { formatDay } from '@/lib/dates'
import { solidSum } from '@/lib/forms'
import { pickHref } from '@/lib/orderLinks'
import { basePrice } from '@/lib/pricing'
import { can } from '@/lib/roles'
import { todayTashkent } from '@/lib/week'
import { DIRECTORY_TABS } from './tabs'

export const metadata: Metadata = { title: 'Каталог' }

const lines = (text: string) =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)

/** Позиции без раздела: в адресе — ?category=none. */
const NO_CATEGORY = 'none'

/** Раздел прайса задаётся адресом: /directory?category=Telegram. */
export default function Page({ searchParams }: PageProps<'/directory'>) {
  return (
    <>
      <PageHeader
        title="Каталог и цены"
        subtitle="Прайс: форматы публикаций и услуги, их каналы, состав и цены."
      >
        <Suspense>
          <CreateAction />
        </Suspense>
      </PageHeader>
      <SubTabs tabs={DIRECTORY_TABS} />
      <Suspense fallback={<Loader />}>
        <Formats searchParams={searchParams} />
      </Suspense>
    </>
  )
}

async function load() {
  const user = await requireSection('/directory')
  const formats = await listFormats()
  const canManage = can(user, 'catalog.write')
  const known = (values: (string | null)[]) => [
    ...new Set(values.flatMap((v) => (v ? [v] : []))),
  ]
  const lists = {
    takenColors: formats.map((f) => f.color),
    categories: known(formats.map((f) => f.category)),
    channels: known(formats.map((f) => f.channel)),
    today: todayTashkent(),
  }
  const create = canManage && <NewFormat lists={lists} />
  const canOrder = can(user, 'orders.write')
  return { formats, canManage, canOrder, lists, create }
}

async function CreateAction() {
  const { formats, create } = await load()
  return formats.length > 0 && create
}

async function Formats({
  searchParams,
}: Pick<PageProps<'/directory'>, 'searchParams'>) {
  const [{ formats, canManage, canOrder, lists, create }, { category }] =
    await Promise.all([load(), searchParams])
  const { today } = lists
  const inCategory = (id: string) =>
    formats.filter((f) => (f.category || NO_CATEGORY) === id)
  const tabs = [...lists.categories, NO_CATEGORY]
    .map((id) => ({
      id,
      label: id === NO_CATEGORY ? 'Без раздела' : id,
      count: inCategory(id).length,
    }))
    .filter((t) => t.count > 0)
  // Незнакомый раздел в адресе — показываем всё.
  const selected = tabs.find((t) => t.id === category)?.id
  const shown = selected ? inCategory(selected) : formats

  return (
    <>
      {formats.length === 0 ? (
        <EmptyState
          icon={BookOpen}
          title="Форматов пока нет"
          description="Добавьте форматы публикаций — без них слот в календаре не забронировать."
          action={create}
        />
      ) : (
        <>
          {tabs.length > 1 && (
            <nav
              aria-label="Разделы прайса"
              className="mb-5 flex flex-wrap gap-2"
            >
              <CategoryLink
                label="Все"
                count={formats.length}
                active={!selected}
              />
              {tabs.map((t) => (
                <CategoryLink key={t.id} {...t} active={t.id === selected} />
              ))}
            </nav>
          )}
          <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
            {shown.map((f) => {
              const included = lines(f.includes)
              const pick = canOrder && pickHref({ kind: 'format', format: f })
              const now = basePrice(f, today)
              // Из цен с одной датой действует внесённая последней.
              const next = f.prices.find((p) => p.validFrom > today)
              const nextPrice = next && basePrice(f, next.validFrom)
              const priceText =
                now !== null
                  ? solidSum(now)
                  : next && nextPrice
                    ? `с ${formatDay(next.validFrom)} — ${solidSum(nextPrice)}`
                    : 'Цена не задана'
              return (
                <article
                  key={f.id}
                  className="flex flex-col rounded-xl border border-line bg-surface *:first:rounded-t-[11px]"
                >
                  <FormatMedia
                    format={{
                      name: f.name,
                      color: f.color,
                      description: f.description,
                      includes: included,
                      impressions: f.impressions,
                      price: priceText,
                      media: f.media,
                    }}
                  />

                  <div className="flex flex-1 flex-col gap-4 p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="break-words font-display text-[17px] font-bold leading-snug text-ink">
                          {f.name}
                        </h3>
                        {(f.sku || f.category) && (
                          <p className="mt-1 text-xs text-ink-muted">
                            {[f.sku, f.category].filter(Boolean).join(' · ')}
                          </p>
                        )}
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        {f.kind === 'service' && (
                          <Badge tone="info">Услуга</Badge>
                        )}
                        {f.packageOnly && (
                          <Badge tone="indigo">Только в пакете</Badge>
                        )}
                        {!f.isActive && <Badge tone="muted">Отключён</Badge>}
                      </div>
                    </div>

                    {f.description && (
                      <p className="whitespace-pre-line text-sm leading-relaxed text-ink-soft">
                        {f.description}
                      </p>
                    )}

                    {included.length > 0 && (
                      <div>
                        <p className="eyebrow mb-1.5 text-ink-muted">
                          Что входит
                        </p>
                        <ul className="space-y-1">
                          {included.map((item) => (
                            <li
                              key={item}
                              className="flex gap-2 text-sm text-ink"
                            >
                              <Check
                                size={15}
                                className="mt-0.5 shrink-0 text-indigo-500"
                              />
                              {item}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    <dl className="mt-auto grid grid-cols-2 gap-px rounded-xl overflow-hidden border border-line bg-line [&>div:nth-last-child(2):nth-child(odd)]:col-span-2">
                      {f.channel && <Stat label="Канал" value={f.channel} />}
                      {f.unit && <Stat label="Единица" value={f.unit} />}
                      {f.slotsPerUnit > 1 && (
                        <Stat
                          label="Выходов в единице"
                          value={String(f.slotsPerUnit)}
                        />
                      )}
                      {f.minQuantity > 1 && (
                        <Stat
                          label="Минимум единиц"
                          value={f.minQuantity.toLocaleString('ru-RU')}
                        />
                      )}
                      {f.impressions > 0 && (
                        <Stat
                          label="Показы"
                          value={f.impressions.toLocaleString('ru-RU')}
                        />
                      )}
                      {Number(f.pricePerImpression) > 0 && (
                        <Stat
                          label="Цена показа"
                          value={solidSum(f.pricePerImpression)}
                        />
                      )}
                      <Stat
                        label="Цена"
                        value={priceText}
                        note={
                          now !== null && next && nextPrice
                            ? `с ${formatDay(next.validFrom)} — ${solidSum(nextPrice)}`
                            : undefined
                        }
                        wide
                      />
                    </dl>

                    {f.prices.length > 0 && (
                      <details className="text-sm">
                        <summary className="cursor-pointer py-1 font-semibold text-ink-soft hover:text-ink focus-ring">
                          История цен · {f.prices.length}
                        </summary>
                        <div className="mt-2">
                          <PriceHistory prices={f.prices} />
                        </div>
                      </details>
                    )}

                    <div className="flex items-center justify-between gap-3 border-t border-line pt-3">
                      <span className="text-xs text-ink-muted tnum">
                        Броней: {f.bookingsCount}
                      </span>
                      <span className="flex items-center gap-1">
                        {canManage && (
                          <EditFormat
                            format={{
                              id: f.id,
                              name: f.name,
                              category: f.category,
                              channel: f.channel,
                              kind: f.kind,
                              unit: f.unit,
                              slotsPerUnit: f.slotsPerUnit,
                              minQuantity: f.minQuantity,
                              packageOnly: f.packageOnly,
                              prices: f.prices,
                              hasBookings: f.bookingsCount > 0,
                              banner: f.banner,
                              bannerSold: f.bannerSold,
                              color: f.color,
                              description: f.description,
                              includes: f.includes,
                              impressions: f.impressions,
                              pricePerImpression: f.pricePerImpression,
                              media: f.media,
                              isActive: f.isActive,
                            }}
                            lists={lists}
                          />
                        )}
                        {pick && (
                          <OrderLink href={pick} label={`Выбрать: ${f.name}`}>
                            Выбрать
                          </OrderLink>
                        )}
                      </span>
                    </div>
                  </div>
                </article>
              )
            })}
          </div>
        </>
      )}
    </>
  )
}

function CategoryLink({
  id,
  label,
  count,
  active,
}: {
  id?: string
  label: string
  count: number
  active: boolean
}) {
  return (
    <Link
      href={id ? `/directory?category=${encodeURIComponent(id)}` : '/directory'}
      scroll={false}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex h-9 items-center gap-2 rounded-md border px-3 text-[13px] font-semibold transition-colors focus-ring',
        active
          ? 'border-forest bg-forest text-white'
          : 'border-input text-ink-soft hover:border-ink hover:text-ink',
      )}
    >
      {label}
      <span className="font-mono text-[11px] tnum">{count}</span>
    </Link>
  )
}
