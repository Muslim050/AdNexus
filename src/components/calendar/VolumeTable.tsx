import Link from 'next/link'
import { Table, Td, Th, Tr } from '@/components/ui/Table'
import { BANNER_UNIT, poolName, showsText } from '@/lib/banners'
import type { BannerPlace } from '@/lib/data/banners'
import { formatDay, formatPeriod } from '@/lib/dates'
import { monthTitle } from '@/lib/week'
import { BANNERS_VIEW } from './types'
import { useCalendarHref } from './useCalendarHref'

/** «Объёмные кампании»: баннеры, которые показывают в месяце этого дня. */
export function VolumeTable({
  places,
  day,
}: {
  places: BannerPlace[]
  day: string
}) {
  const calendarHref = useCalendarHref()
  const sales = places
    .flatMap((place) => place.booked.map((sale) => ({ place, sale })))
    .sort(
      (a, b) =>
        a.sale.startDate.localeCompare(b.sale.startDate) ||
        a.sale.endDate.localeCompare(b.sale.endDate),
    )
  return (
    <section className="rounded-xl border border-line bg-surface p-3 sm:p-4">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="font-display text-[16px] font-bold text-ink">
          Объёмные кампании
          <span className="font-normal text-ink-muted">
            , {monthTitle(day).toLowerCase()}
          </span>
        </h2>
        <Link
          href={calendarHref(BANNERS_VIEW, day)}
          className="text-[13px] font-semibold text-indigo-600 underline-offset-2 hover:underline focus-ring"
        >
          Занятость мест
        </Link>
      </div>
      {sales.length === 0 ? (
        <p className="rounded-lg bg-hatch px-4 py-8 text-center text-sm text-ink-muted">
          В этом месяце показов нет
        </p>
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Период</Th>
              <Th>Инвентарь</Th>
              <Th>План</Th>
              <Th>Факт</Th>
            </tr>
          </thead>
          <tbody>
            {sales.map(({ place, sale }) => {
              const [fact] = sale.facts
              return (
                <Tr key={sale.id}>
                  <Td className="whitespace-nowrap tnum">
                    {formatPeriod(sale.startDate, sale.endDate)}
                  </Td>
                  <Td className="[overflow-wrap:anywhere]">
                    <span className="block font-semibold text-ink">
                      {poolName(place)}
                    </span>
                    {sale.product} · {sale.client}
                  </Td>
                  <Td className="tnum">
                    {showsText(sale.units * BANNER_UNIT, sale.measure)}
                  </Td>
                  <Td className="tnum">
                    {fact
                      ? `${showsText(fact.impressions, sale.measure)} на ${formatDay(fact.measuredOn)}`
                      : 'Не внесён'}
                  </Td>
                </Tr>
              )
            })}
          </tbody>
        </Table>
      )}
    </section>
  )
}
