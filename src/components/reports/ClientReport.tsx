import type { ReactNode } from 'react'
import { Logo } from '@/components/Logo'
import { Badge } from '@/components/ui/Badge'
import { showText } from '@/lib/banners'
import {
  CLIENT_STATUS,
  reportSubject,
  type ReportData,
  type ReportPublication,
} from '@/lib/clientReport'
import { formatDay, formatMoment, formatPeriod } from '@/lib/dates'
import { formatSum } from '@/lib/forms'
import { PrintButton } from './PrintButton'

const num = (n: number) => n.toLocaleString('ru-RU')

/** Страница отчёта для клиента; она же уходит в PDF через печать. */
export function ClientReport({
  data,
  version,
  filesHref,
}: {
  data: ReportData
  version: number
  /** Адрес скриншотов; дальше — номер публикации. */
  filesHref: string
}) {
  return (
    <main className="min-h-dvh bg-paper px-4 py-6 [print-color-adjust:exact] sm:py-10 print:bg-white print:p-0">
      <ReportSheet
        data={data}
        version={version}
        shotHref={(_, i) => `${filesHref}/${i}`}
        action={<PrintButton />}
      />
    </main>
  )
}

/** Сам отчёт: на странице клиента и в предпросмотре кабинета. */
export function ReportSheet({
  data: d,
  version,
  shotHref,
  action,
}: {
  data: ReportData
  /** null — предпросмотр: версии ещё нет, а заголовок страницы уже есть. */
  version: number | null
  shotHref: (
    shot: NonNullable<ReportPublication['screenshot']>,
    index: number,
  ) => string
  action?: ReactNode
}) {
  const Title = version === null ? 'h2' : 'h1'
  const t = d.totals
  const left = [
    t.waiting > 0 && `публикаций впереди или без подтверждения: ${t.waiting}`,
    t.noImpressions > 0 && `ждём показы: ${t.noImpressions}`,
    !!t.unverified && `показы на проверке: ${t.unverified}`,
    d.services.length > t.servicesDone &&
      `услуг в работе: ${d.services.length - t.servicesDone}`,
  ].filter(Boolean)

  return (
    <div className="mx-auto max-w-[900px] space-y-6 [print-color-adjust:exact] print:max-w-none">
      <header className="space-y-5 rounded-xl border border-line bg-surface p-5 sm:p-7 print:border-0 print:p-0">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Logo />
          {action}
        </div>
        <div>
          <p className="eyebrow text-ink-muted">Отчёт о размещениях</p>
          <Title className="mt-1 font-display text-2xl font-bold text-ink [overflow-wrap:anywhere] sm:text-3xl">
            {d.advertiser}
          </Title>
          <p className="mt-2">
            <Badge tone={d.final ? 'success' : 'info'}>
              {d.final ? 'Итоговый' : 'Промежуточный'}
            </Badge>
          </p>
        </div>
        <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
          {(d.order !== null || d.contract) && (
            <Fact label="Основание">
              {reportSubject(d)}
              {d.order !== null && `, договор № ${d.contract}`}
            </Fact>
          )}
          {d.agency && <Fact label="Агентство">{d.agency}</Fact>}
          {d.campaign && <Fact label="Кампания">{d.campaign}</Fact>}
          {(d.from || d.to) && (
            <Fact label="Период">{formatPeriod(d.from, d.to)}</Fact>
          )}
          <Fact label="Данные на">
            {formatMoment(d.takenAt)} по Ташкенту
            {version !== null && `, версия ${version}`}
          </Fact>
        </dl>
        {d.note && (
          <p className="whitespace-pre-line border-l-2 border-indigo-500 pl-3 text-sm text-ink-soft [overflow-wrap:anywhere]">
            {d.note}
          </p>
        )}
      </header>

      <section className="grid break-inside-avoid gap-2 sm:grid-cols-3 sm:gap-4">
        {d.publications.length > 0 && (
          <Total
            label="Публикации вышли"
            value={`${t.released} из ${d.publications.length}`}
            note={t.missed > 0 ? `не вышло: ${t.missed}` : ''}
          />
        )}
        {(t.planImpressions > 0 || t.impressions > 0 || !!t.unverified) && (
          <Total
            label="Показы"
            value={
              // Ни одного проверенного числа: ноль здесь читался бы как итог.
              t.unverified &&
              d.publications.every((p) => p.impressions === null)
                ? 'на проверке'
                : num(t.impressions)
            }
            note={[
              t.planImpressions > 0 && `по плану ${num(t.planImpressions)}`,
              t.noImpressions > 0 && `нет данных у ${t.noImpressions}`,
              !!t.unverified && `на проверке у ${t.unverified}`,
            ]
              .filter(Boolean)
              .join(', ')}
          />
        )}
        {d.services.length > 0 && (
          <Total
            label="Услуги выполнены"
            value={`${t.servicesDone} из ${d.services.length}`}
          />
        )}
        {d.money && (
          <>
            <Total label="Стоимость" value={formatSum(d.money.total)} />
            <Total label="Оплачено" value={formatSum(d.money.paid)} />
            <Total label="Осталось оплатить" value={formatSum(d.money.left)} />
          </>
        )}
      </section>
      {left.length > 0 && (
        <p className="text-sm text-ink-soft">
          Отчёт промежуточный: {left.join('; ')}.
        </p>
      )}

      {d.publications.length > 0 && (
        <Section title="Публикации">
          {d.publications.map((p, i) => (
            <Publication
              key={i}
              p={p}
              shot={p.screenshot && shotHref(p.screenshot, i)}
              about={[p.brand, p.campaign !== d.campaign && p.campaign]
                .filter(Boolean)
                .join(' · ')}
            />
          ))}
        </Section>
      )}

      {d.services.length > 0 && (
        <Section title="Услуги">
          {d.services.map((s, i) => (
            <li
              key={i}
              className="flex break-inside-avoid flex-wrap items-start justify-between gap-x-6 gap-y-2 p-4"
            >
              <div className="min-w-0 text-sm">
                <h3 className="font-semibold text-ink [overflow-wrap:anywhere]">
                  {s.name}
                </h3>
                {s.brand && (
                  <p className="mt-1 text-ink-muted [overflow-wrap:anywhere]">
                    {s.brand}
                  </p>
                )}
                <p className="mt-1 text-ink-soft">
                  {num(s.quantity)} {s.unit || 'шт.'} ·{' '}
                  {s.startDate
                    ? showText(s.startDate, s.dueDate)
                    : `срок ${formatDay(s.dueDate)}`}
                  {s.pack && ` · пакет «${s.pack}»`}
                </p>
                {s.amount !== undefined && (
                  <p className="mt-1 text-ink-soft">
                    {s.amount === null
                      ? 'Входит в цену пакета'
                      : `Стоимость ${formatSum(s.amount)}`}
                  </p>
                )}
              </div>
              <Badge tone={s.done ? 'success' : 'muted'}>
                {s.done ? 'Выполнена' : 'В работе'}
              </Badge>
            </li>
          ))}
        </Section>
      )}
    </div>
  )
}

function Publication({
  p,
  shot,
  about,
}: {
  p: ReportPublication
  shot: string | null
  /** Бренд и кампания, если они не те, что в шапке. */
  about: string
}) {
  const status = CLIENT_STATUS[p.status]
  const short =
    p.impressions === null ? 0 : Math.max(0, p.planImpressions - p.impressions)
  return (
    <li className="break-inside-avoid p-4">
      <div className="flex flex-col gap-4 sm:flex-row sm:justify-between">
        <div className="min-w-0 flex-1 text-sm">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h3 className="font-semibold text-ink [overflow-wrap:anywhere]">
              {p.name}
            </h3>
            <Badge tone={status.tone}>{status.label}</Badge>
          </div>
          {about && (
            <p className="mt-1 text-ink-muted [overflow-wrap:anywhere]">
              {about}
            </p>
          )}
          <dl className="mt-3 grid gap-x-6 gap-y-2 sm:grid-cols-2">
            <Fact label="План">
              {formatDay(p.date)}, {p.time}
            </Fact>
            {p.publishedAt && (
              <Fact label="Вышла">{formatMoment(p.publishedAt)}</Fact>
            )}
            {p.status === 'released' &&
              (p.planImpressions > 0 ||
                p.impressions !== null ||
                p.unverified) && (
                <Fact label="Показы">
                  {p.impressions !== null
                    ? num(p.impressions)
                    : p.unverified
                      ? 'на проверке'
                      : 'нет данных'}
                  {p.planImpressions > 0 && ` из ${num(p.planImpressions)}`}
                  {short > 0 && `, не хватает ${num(short)}`}
                </Fact>
              )}
            {p.amount !== undefined && (
              <Fact label="Стоимость">{formatSum(p.amount)}</Fact>
            )}
          </dl>
          {p.link && (
            <a
              href={p.link}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 inline-block text-indigo-700 underline underline-offset-2 [overflow-wrap:anywhere] focus-ring"
            >
              {p.link}
            </a>
          )}
        </div>
        {shot && (
          <a
            href={shot}
            target="_blank"
            rel="noopener noreferrer"
            className="shrink-0 self-start focus-ring"
          >
            {/* Загружаем сразу, иначе в PDF останутся пустые места. */}
            {/* eslint-disable-next-line @next/next/no-img-element -- файл отдаёт адрес с ключом, оптимизатор картинок его не прочтёт */}
            <img
              src={shot}
              alt={`Скриншот публикации «${p.name}» от ${formatDay(p.date)}`}
              className="max-h-64 max-w-full rounded-xl border border-line object-contain sm:max-w-56"
            />
          </a>
        )}
      </div>
    </li>
  )
}

const Fact = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="min-w-0">
    <dt className="text-xs text-ink-muted">{label}</dt>
    <dd className="text-ink [overflow-wrap:anywhere]">{children}</dd>
  </div>
)

const Total = ({
  label,
  value,
  note,
}: {
  label: string
  value: string
  note?: string
}) => (
  <div className="rounded-xl border border-line bg-surface px-4 py-3">
    <p className="text-xs text-ink-muted">{label}</p>
    <p className="mt-0.5 font-display text-lg font-bold text-ink tnum">
      {value}
    </p>
    {note && <p className="mt-0.5 text-xs text-ink-muted">{note}</p>}
  </div>
)

const Section = ({
  title,
  children,
}: {
  title: string
  children: ReactNode
}) => (
  <section>
    <h2 className="mb-3 break-after-avoid font-display text-lg font-bold text-ink">
      {title}
    </h2>
    {/* В печати рамка у каждой строки: общая осталась бы пустой, когда карточка
        уходит на следующую страницу. */}
    <ul className="divide-y divide-line rounded-xl border border-line bg-surface print:space-y-3 print:divide-y-0 print:border-0 print:[&>li]:border print:[&>li]:border-line">
      {children}
    </ul>
  </section>
)
