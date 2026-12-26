'use client'

import { useRef, useState } from 'react'
import { CalendarOff, SlidersHorizontal } from 'lucide-react'
import {
  blockChannel,
  saveChannelRule,
  unblockChannel,
} from '@/app/actions/channels'
import { CreateDrawer, FormDrawer } from '@/components/forms/CreateDrawer'
import { Button } from '@/components/ui/Button'
import { useConfirm } from '@/components/ui/Confirm'
import { DatePicker } from '@/components/ui/DatePicker'
import { Field, Input, Textarea } from '@/components/ui/Field'
import { useToast } from '@/components/ui/Toast'
import { MAX_DAILY, MAX_INTERVAL } from '@/lib/channels'
import type { ChannelRow } from '@/lib/data/channels'
import { formatDay, formatPeriod } from '@/lib/dates'
import type { FormState } from '@/lib/forms'
import { safeAction } from '@/lib/safeAction'

/** «Правила» и «Закрыть даты» — кнопки карточки канала. */
export function ChannelActions({
  channel: c,
  today,
}: {
  channel: ChannelRow
  today: string
}) {
  const [open, setOpen] = useState(false)
  const [round, setRound] = useState(0)
  return (
    <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-3">
      <Button
        size="sm"
        variant="secondary"
        aria-label={`Правила канала ${c.channel}`}
        onClick={() => {
          setRound((r) => r + 1)
          setOpen(true)
        }}
      >
        <SlidersHorizontal size={14} />
        Правила
      </Button>
      <FormDrawer
        open={open}
        onClose={() => setOpen(false)}
        round={round}
        title="Правила канала"
        description={c.channel}
        icon={SlidersHorizontal}
        action={saveChannelRule}
        submitLabel="Сохранить"
        dialog
      >
        {({ errors }) => (
          <>
            <input type="hidden" name="channel" value={c.channel} />
            <Field
              label="Публикаций в день"
              hint="Пусто — без лимита."
              error={errors?.dailyLimit}
            >
              <Input
                name="dailyLimit"
                inputMode="numeric"
                maxLength={String(MAX_DAILY).length}
                defaultValue={c.dailyLimit ?? ''}
              />
            </Field>
            <Field
              label="Минут между публикациями"
              hint="Не меньше стольких. Пусто — любой интервал."
              error={errors?.minInterval}
            >
              <Input
                name="minInterval"
                inputMode="numeric"
                maxLength={String(MAX_INTERVAL).length}
                defaultValue={c.minInterval ?? ''}
              />
            </Field>
          </>
        )}
      </FormDrawer>
      <CreateDrawer
        size="sm"
        variant="secondary"
        label="Закрыть даты"
        title="Закрыть канал"
        description={c.channel}
        icon={CalendarOff}
        action={blockChannel}
        submitLabel="Закрыть даты"
        dialog
      >
        {({ errors }) => (
          <>
            <input type="hidden" name="channel" value={c.channel} />
            <BlockPeriod today={today} errors={errors} />
            <Field
              label="Причина"
              required
              hint="Рекламодатель её не видит. Принятые брони останутся."
              error={errors?.reason}
            >
              <Textarea name="reason" rows={2} maxLength={500} />
            </Field>
          </>
        )}
      </CreateDrawer>
    </div>
  )
}

/** Первый и последний день: конец не остаётся раньше начала. */
function BlockPeriod({
  today,
  errors,
}: {
  today: string
  errors: FormState['errors']
}) {
  const [start, setStart] = useState(today)
  const [end, setEnd] = useState(today)
  return (
    <div className="grid gap-5 sm:grid-cols-2">
      <Field label="Первый день" required error={errors?.startDate}>
        <DatePicker
          name="startDate"
          value={start}
          onChange={(day) => {
            setStart(day)
            if (end < day) setEnd(day)
          }}
          min={today}
        />
      </Field>
      <Field label="Последний день" required error={errors?.endDate}>
        <DatePicker name="endDate" value={end} onChange={setEnd} min={start} />
      </Field>
    </div>
  )
}

/** Закрытые дни канала и публикации, которые успели на них встать. */
export function ChannelBlocks({
  channel,
  blocks,
  canManage,
}: {
  channel: string
  blocks: ChannelRow['blocks']
  canManage: boolean
}) {
  const toast = useToast()
  const confirm = useConfirm()
  const heading = useRef<HTMLParagraphElement>(null)
  const [pending, setPending] = useState<string | null>(null)

  const remove = async (block: ChannelRow['blocks'][number]) => {
    const sure = await confirm({
      title: 'Открыть канал?',
      description: `${channel}, ${formatPeriod(block.startDate, block.endDate)}`,
      body: 'На эти дни снова можно будет ставить публикации.',
      confirmText: 'Открыть',
      tone: 'primary',
    })
    if (!sure) return
    setPending(block.id)
    const result = await safeAction(
      unblockChannel(block.id),
      'Не удалось открыть канал. Проверьте связь и попробуйте ещё раз.',
    )
    setPending(null)
    if (result.error) {
      toast.error(result.error)
      return
    }
    toast.success(result.message ?? 'Канал снова открыт')
    // Строка исчезнет вместе с кнопкой.
    heading.current?.focus()
  }

  return (
    <div>
      <p
        ref={heading}
        tabIndex={-1}
        className="eyebrow mb-1.5 text-ink-muted outline-none"
      >
        Закрытые дни
      </p>
      {blocks.length === 0 ? (
        <p className="text-sm text-ink-muted">Нет</p>
      ) : (
        <ul className="divide-y divide-line border-y border-line">
          {blocks.map((b) => (
            <li key={b.id} className="space-y-1 py-2 text-sm">
              <div className="flex items-start justify-between gap-3">
                <p className="font-semibold text-ink tnum">
                  {formatPeriod(b.startDate, b.endDate)}
                </p>
                {canManage && (
                  <button
                    type="button"
                    disabled={pending !== null}
                    onClick={() => remove(b)}
                    aria-label={`Открыть ${channel}: ${formatPeriod(b.startDate, b.endDate)}`}
                    className="text-xs font-semibold text-indigo-600 underline-offset-2 hover:underline focus-ring disabled:opacity-60"
                  >
                    {pending === b.id ? 'Открываем…' : 'Открыть'}
                  </button>
                )}
              </div>
              <p className="whitespace-pre-line text-ink-soft [overflow-wrap:anywhere]">
                {b.reason}
              </p>
              <p className="text-xs text-ink-muted">{b.createdBy}</p>
              {b.booked.length > 0 && (
                <div className="border-l-2 border-warning bg-warning/8 px-3 py-2 text-xs text-warning">
                  <p className="font-semibold">
                    Уже стоят публикации: {b.booked.length}
                  </p>
                  <ul>
                    {b.booked.map((s) => (
                      <li key={s.id} className="tnum">
                        {formatDay(s.date)}, {s.time} ·{' '}
                        {s.advertiserName ?? 'без рекламодателя'}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
