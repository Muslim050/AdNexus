'use client'

import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '@/lib/cn'
import { BOOKING_STATUS, BOOKING_STATUSES } from '@/lib/bookings'
import { groupByChannel, nameInChannel } from '@/lib/formats'
import { textOn } from '@/lib/palette'

import type { FormatChoice } from './BookingFields'

type Toggle = (ids: string[], shown: boolean) => void

/**
 * Легенда форматов с галочками — скрыть или показать формат в календаре.
 * Форматов десятки, поэтому они собраны по каналам: галочка канала
 * переключает его целиком, стрелка раскрывает форматы.
 */
export function FormatLegend({
  formats,
  hidden,
  onToggle,
}: {
  formats: FormatChoice[]
  hidden: string[]
  onToggle: Toggle
}) {
  if (formats.length === 0) return null
  const groups = groupByChannel(formats)
  return (
    <div>
      <p className="eyebrow mb-2 text-ink-muted">Форматы</p>
      <ul className="space-y-0.5">
        {groups.map((g) =>
          // Одна группа — сворачивать нечего; один формат — группа не нужна.
          groups.length === 1 || g.formats.length === 1 ? (
            g.formats.map((f) => (
              <li key={f.id}>
                <FormatCheck format={f} hidden={hidden} onToggle={onToggle} />
              </li>
            ))
          ) : (
            <ChannelGroup
              key={g.label}
              label={g.label}
              formats={g.formats}
              hidden={hidden}
              onToggle={onToggle}
            />
          ),
        )}
      </ul>
    </div>
  )
}

function ChannelGroup({
  label,
  formats,
  hidden,
  onToggle,
}: {
  label: string
  formats: FormatChoice[]
  hidden: string[]
  onToggle: Toggle
}) {
  const [open, setOpen] = useState(false)
  const ids = formats.map((f) => f.id)
  const shown = ids.filter((id) => !hidden.includes(id)).length
  return (
    <li>
      <div className="flex items-center">
        <Check
          className="min-w-0 flex-1"
          color={formats[0].color}
          checked={shown === ids.length}
          mixed={shown > 0 && shown < ids.length}
          onChange={(next) => onToggle(ids, next)}
        >
          {label}
        </Check>
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-label={`Форматы: ${label}`}
          className="flex h-8 shrink-0 items-center gap-1 px-1.5 text-ink-muted transition-colors hover:text-ink pointer-coarse:h-10 pointer-coarse:px-3 focus-ring"
        >
          <span className="font-mono text-[11px] tnum">{formats.length}</span>
          <ChevronDown
            size={14}
            aria-hidden="true"
            className={cn('transition-transform', !open && '-rotate-90')}
          />
        </button>
      </div>
      {open && (
        <ul className="space-y-0.5 pl-4">
          {formats.map((f) => (
            <li key={f.id}>
              <FormatCheck
                format={f}
                hidden={hidden}
                onToggle={onToggle}
                inChannel
              />
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}

function FormatCheck({
  format: f,
  hidden,
  onToggle,
  inChannel,
}: {
  format: FormatChoice
  hidden: string[]
  onToggle: Toggle
  /** Внутри группы канала его название не повторяем. */
  inChannel?: boolean
}) {
  return (
    <Check
      color={f.color}
      checked={!hidden.includes(f.id)}
      onChange={(next) => onToggle([f.id], next)}
      title={f.name}
      strike={!f.isActive}
    >
      {inChannel ? nameInChannel(f) : f.name}
    </Check>
  )
}

function Check({
  color,
  checked,
  mixed = false,
  onChange,
  title,
  strike,
  className,
  children,
}: {
  color: string
  checked: boolean
  /** Показана только часть группы. */
  mixed?: boolean
  onChange: (checked: boolean) => void
  title?: string
  strike?: boolean
  className?: string
  children: string
}) {
  return (
    <label
      title={title ?? children}
      // relative держит скрытый input внутри: иначе он растягивает страницу.
      className={cn(
        'relative flex cursor-pointer items-center gap-2.5 px-1 py-1.5 text-[13px] text-ink-soft hover:bg-ink/4',
        className,
      )}
    >
      <input
        type="checkbox"
        checked={checked}
        ref={(el) => {
          if (el) el.indeterminate = mixed
        }}
        onChange={(e) => onChange(e.target.checked)}
        className="peer sr-only"
      />
      <span
        className="flex h-[18px] w-[18px] shrink-0 rounded-sm items-center justify-center border-2 peer-focus-visible:ring-2 peer-focus-visible:ring-indigo-500 peer-focus-visible:ring-offset-1"
        style={{
          borderColor: color,
          background: checked ? color : 'transparent',
        }}
      >
        {checked && (
          <svg viewBox="0 0 12 12" className="h-3 w-3" aria-hidden="true">
            <path
              d="M2.5 6.2 5 8.5l4.5-5"
              fill="none"
              stroke={textOn(color)}
              strokeWidth="1.8"
            />
          </svg>
        )}
        {mixed && <span className="h-2 w-2" style={{ background: color }} />}
      </span>
      <span
        className={cn(
          'min-w-0 break-words leading-tight',
          strike && 'line-through',
        )}
      >
        {children}
      </span>
    </label>
  )
}

/** Цвета точек статусов — как в плашке на слоте. */
export function StatusLegend() {
  return (
    <div>
      <p className="eyebrow mb-2 text-ink-muted">Статусы</p>
      <ul className="space-y-1.5">
        {BOOKING_STATUSES.map((status) => (
          <li key={status} className="flex items-center gap-2.5 px-1">
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-[3px]"
              style={{ background: BOOKING_STATUS[status].dot }}
            />
            <span className="text-[13px] text-ink-soft">
              {BOOKING_STATUS[status].label}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
