'use client'

import { useRef, useTransition, type ReactNode } from 'react'
import { Check, Undo2 } from 'lucide-react'
import { setServiceDone } from '@/app/actions/orders'
import { BannerFact } from '@/components/banners/BannerFact'
import { MaterialBlock } from '@/components/calendar/MaterialBlock'
import { StatusChip } from '@/components/calendar/StatusChip'
import type { CalendarSlot } from '@/components/calendar/types'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { useToast } from '@/components/ui/Toast'
import { showText } from '@/lib/banners'
import type { Obligation, ServiceObligation } from '@/lib/data/deliveries'
import { formatDay, formatMoment } from '@/lib/dates'
import { VERDICT, checkFact } from '@/lib/facts'
import { unitCount } from '@/lib/packages'
import { reaches, type Right, type Role } from '@/lib/roles'
import { safeAction } from '@/lib/safeAction'
import type { nowTashkent } from '@/lib/useNow'
import { FactBlock } from './FactBlock'
import { StatBlock } from './StatBlock'
import { StatForm } from './StatForm'

type Now = ReturnType<typeof nowTashkent> | null

/** «Обязательство i / N»: публикация, баннер или услуга. */
export function ObligationCard({
  obligation: o,
  total,
  orderVisible,
  role,
  now,
}: {
  obligation: Obligation
  total: number
  /** Заказ человеку виден: его услуги он вправе менять. */
  orderVisible: boolean
  role: Role
  /** null — время ещё не прочитали. */
  now: Now
}) {
  const place = `Обязательство ${o.n} / ${total}`
  return o.kind === 'slot' ? (
    <SlotCard slot={o.slot} place={place} role={role} now={now} />
  ) : (
    <ServiceCard
      service={o.service}
      place={place}
      may={(right) => reaches(role, right, orderVisible)}
      now={now}
    />
  )
}

function Card({
  place,
  title,
  plan,
  status,
  children,
}: {
  place: string
  title: string
  plan: string
  status: ReactNode
  children: ReactNode
}) {
  return (
    <article className="rounded-xl border border-line bg-surface p-4 sm:p-5">
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 border-b border-line pb-4">
        <div className="min-w-0">
          <p className="eyebrow text-ink-muted">{place}</p>
          <h2 className="mt-1 font-display text-lg font-bold text-ink [overflow-wrap:anywhere]">
            {title}
          </h2>
          <p className="mt-0.5 text-[13px] text-ink-muted tnum">{plan}</p>
        </div>
        {status}
      </header>
      {children}
    </article>
  )
}

const Heading = ({ children }: { children: ReactNode }) => (
  <h3 className="mb-3 text-[15px] font-bold text-ink">{children}</h3>
)

function SlotCard({
  slot,
  place,
  role,
  now,
}: {
  slot: CalendarSlot
  place: string
  role: Role
  now: Now
}) {
  const statRef = useRef<HTMLHeadingElement>(null)
  const may = (right: Right) => reaches(role, right, !slot.moneyHidden)
  const { fact } = slot
  const started =
    !!now && `${slot.date} ${slot.time}` <= `${now.date} ${now.time}`
  const { verdict } = checkFact(slot, fact)
  const published = fact?.outcome === 'published'
  const reasons = slot.events.filter((e) => e.reason && e.kind !== 'moved')

  return (
    <Card
      place={place}
      title={[slot.formatName, slot.orderItemName || slot.campaignName]
        .filter(Boolean)
        .join(' · ')}
      plan={`План: ${formatDay(slot.date)}, ${slot.time}`}
      status={
        fact || started ? (
          <Badge tone={VERDICT[verdict].tone} dot>
            {VERDICT[verdict].label}
          </Badge>
        ) : (
          <StatusChip status={slot.status} />
        )
      }
    >
      {reasons.map((e) => (
        <p
          key={e.id}
          className="mt-4 border-l-2 border-warning bg-warning/8 px-3 py-2 text-sm text-warning [overflow-wrap:anywhere]"
        >
          {e.kind === 'late' ? 'Причина поздней брони' : 'Сверх правил канала'}:{' '}
          {e.reason}
        </p>
      ))}
      <div className="grid gap-x-8 gap-y-6 py-5 lg:grid-cols-2">
        <section className="min-w-0">
          <Heading>Материал и согласование</Heading>
          <MaterialBlock
            slot={slot}
            canReview={may('materials.review')}
            canUpload={may('materials.upload')}
            inline
          />
        </section>
        <section className="min-w-0">
          <Heading>Факт исполнения</Heading>
          {fact || started ? (
            <FactBlock
              slot={slot}
              canEdit={may('facts.write')}
              startOpen
              ownStats
            />
          ) : (
            <p className="text-sm text-ink-muted">
              Факт вносят после планового времени.
            </p>
          )}
        </section>
      </div>
      <section className="border-t border-line pt-5">
        <h3
          ref={statRef}
          tabIndex={-1}
          className="mb-3 w-fit text-[15px] font-bold text-ink focus-ring"
        >
          Статистика
        </h3>
        {published ? (
          <div className="space-y-4">
            {may('facts.write') && (
              <StatForm
                // Показы сменились — в полях новые. По id версии нельзя: её создаёт
                // и новый скриншот в факте, а введённое здесь пропало бы.
                key={`${fact.impressions}|${slot.stats[0]?.measuredOn}|${slot.stats[0]?.source}`}
                slot={slot}
                onDone={() => statRef.current?.focus()}
              />
            )}
            {fact.impressions === null && !may('facts.write') && (
              <p className="text-sm text-ink-muted">Показы ещё не внесены.</p>
            )}
            <StatBlock slot={slot} />
          </div>
        ) : (
          <p className="text-sm text-ink-muted">
            {fact
              ? 'Публикация не вышла — показов нет.'
              : 'Показы вносят после факта выхода.'}
          </p>
        )}
      </section>
    </Card>
  )
}

function ServiceCard({
  service: s,
  place,
  may,
  now,
}: {
  service: ServiceObligation
  place: string
  may: (right: Right) => boolean
  now: Now
}) {
  const toast = useToast()
  const [pending, start] = useTransition()
  const done = s.doneAt !== null
  const late = !done && !s.startDate && !!now && s.dueDate < now.date

  const toggle = () =>
    start(async () => {
      const result = await safeAction(
        setServiceDone(s.id, !done),
        'Не удалось сохранить отметку. Попробуйте ещё раз.',
      )
      if (result.ok) toast.success(result.message ?? 'Сохранено')
      else toast.error(result.error ?? 'Не удалось сохранить отметку')
    })

  return (
    <Card
      place={place}
      title={[s.name, s.itemName !== s.name && s.itemName]
        .filter(Boolean)
        .join(' · ')}
      plan={[
        unitCount(s.quantity, s.unit),
        s.startDate
          ? showText(s.startDate, s.dueDate)
          : `срок ${formatDay(s.dueDate)}`,
        s.note,
      ]
        .filter(Boolean)
        .join(' · ')}
      status={
        <Badge tone={done ? 'success' : late ? 'danger' : 'muted'} dot>
          {done ? 'Выполнено' : late ? 'Срок прошёл' : 'В работе'}
        </Badge>
      }
    >
      <div className="grid gap-x-8 gap-y-6 pt-5 lg:grid-cols-2">
        {s.startDate && s.measure && now && (
          <section className="min-w-0">
            <Heading>Показы баннера</Heading>
            <BannerFact
              banner={{
                id: s.id,
                measure: s.measure,
                units: s.quantity,
                startDate: s.startDate,
                endDate: s.dueDate,
                facts: s.facts,
              }}
              today={now.date}
              canEdit={may('facts.write')}
            />
          </section>
        )}
        <section className="min-w-0">
          <Heading>Факт исполнения</Heading>
          <p className="mb-3 text-sm text-ink-soft">
            {s.doneAt
              ? `Отметил: ${s.doneBy}, ${formatMoment(s.doneAt)}`
              : 'Отметки о выполнении нет.'}
          </p>
          {may('services.write') && (
            <Button
              size="sm"
              variant={done ? 'ghost' : 'secondary'}
              onClick={toggle}
              disabled={pending}
            >
              {done ? <Undo2 size={15} /> : <Check size={15} />}
              {pending
                ? 'Сохраняем…'
                : done
                  ? 'Снять отметку'
                  : 'Отметить выполненной'}
            </Button>
          )}
        </section>
      </div>
    </Card>
  )
}
