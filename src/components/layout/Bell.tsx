'use client'

import { useRef, useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Bell as BellIcon, ChevronRight } from 'lucide-react'
import { readMoves } from '@/app/actions/attention'
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/shadcn/popover'
import { useToast } from '@/components/ui/Toast'
import { cn } from '@/lib/cn'
import type { AttentionItem } from '@/lib/data/attention'
import { safeAction } from '@/lib/safeAction'

/**
 * Колокольчик: личный список дел. Число — только когда что-то есть; при
 * открытии список обновляется с сервера. null — список не загрузился: кабинет
 * из-за этого не падает, но и «дел нет» не говорим.
 */
export function Bell({ items }: { items: AttentionItem[] | null }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [refreshing, startRefresh] = useTransition()
  const heading = useRef<HTMLHeadingElement>(null)
  const waiting = (items ?? []).filter((it) => it.count > 0)
  const total = waiting.reduce((n, it) => n + it.count, 0)
  const close = () => setOpen(false)

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (next) startRefresh(() => router.refresh())
      }}
    >
      <PopoverTrigger
        aria-label={
          !items
            ? 'Дела не загрузились'
            : total
              ? `Ваши дела: ${total}`
              : 'Дел нет'
        }
        className="relative flex h-10 w-10 shrink-0 items-center justify-center text-white/70 transition-colors hover:bg-white/5 hover:text-white data-popup-open:bg-white/5 data-popup-open:text-white focus-ring"
      >
        <BellIcon size={18} aria-hidden="true" />
        {total > 0 && (
          <span
            aria-hidden="true"
            className="absolute right-1 top-1 min-w-4 bg-lime-300 px-1 text-center font-mono text-[10px] font-bold leading-4 text-forest tnum"
          >
            {total > 99 ? '99+' : total}
          </span>
        )}
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={10}
        className="w-[min(24rem,calc(100vw-1.5rem))] gap-0 rounded-none border border-line p-0 shadow-lift ring-0"
      >
        <div className="h-[3px] shrink-0 bg-indigo-500" />
        <PopoverTitle
          ref={heading}
          tabIndex={-1}
          className={cn(
            'border-b border-line px-4 py-3 text-sm font-semibold text-ink outline-none transition-opacity',
            refreshing && 'opacity-60',
          )}
        >
          Ваши дела
        </PopoverTitle>
        {!items ? (
          <p role="alert" className="px-4 py-5 text-sm text-danger">
            Не удалось загрузить дела. Закройте список и откройте ещё раз.
          </p>
        ) : waiting.length === 0 ? (
          <p className="px-4 py-5 text-sm text-ink-muted">
            Всё разобрано: ничего не ждёт.
          </p>
        ) : (
          <div className="max-h-[min(70vh,34rem)] overflow-y-auto">
            {waiting.map((it) => (
              <Group
                key={it.kind}
                item={it}
                onOpen={close}
                onRead={() => heading.current?.focus()}
              />
            ))}
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}

function Group({
  item: it,
  onOpen,
  onRead,
}: {
  item: AttentionItem
  /** Ссылка на текущую страницу перехода не даёт — закрываем сами. */
  onOpen: () => void
  /** Группа могла исчезнуть — фокус переводит список. */
  onRead: () => void
}) {
  const more = it.count - it.tasks.length
  return (
    <section className="border-b border-line last:border-0">
      <div className="flex items-center gap-3 bg-paper/70 px-4 py-2">
        <span className="min-w-8 bg-forest px-1.5 py-0.5 text-center font-mono text-xs font-bold text-white tnum">
          {it.count}
        </span>
        <h3 className="min-w-0 flex-1 text-[13px] font-semibold text-ink">
          {it.label}
        </h3>
        {it.href ? (
          <Link
            href={it.href}
            onClick={onOpen}
            aria-label={`${it.label}: открыть раздел`}
            className="flex shrink-0 items-center text-xs font-semibold text-indigo-600 hover:underline focus-ring"
          >
            Все
            <ChevronRight size={14} aria-hidden="true" />
          </Link>
        ) : (
          <ReadButton ids={it.tasks.map((t) => t.id)} onRead={onRead} />
        )}
      </div>
      <ul className="divide-y divide-line">
        {it.tasks.map((t) => (
          <li key={t.id}>
            <Link
              href={t.href}
              onClick={onOpen}
              className="block px-4 py-2.5 text-sm transition-colors hover:bg-indigo-50/60 focus-ring"
            >
              <span className="block font-semibold text-ink [overflow-wrap:anywhere]">
                {t.title}
              </span>
              <span
                className={cn(
                  'block text-xs [overflow-wrap:anywhere]',
                  t.late ? 'text-danger' : 'text-ink-muted',
                )}
              >
                {t.note}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {more > 0 && (
        <p className="px-4 pb-2.5 text-xs text-ink-muted">и ещё {more}</p>
      )}
    </section>
  )
}

/** Отмечает прочитанными ровно те переносы, что показаны. */
function ReadButton({ ids, onRead }: { ids: string[]; onRead: () => void }) {
  const toast = useToast()
  const [pending, start] = useTransition()
  // Не disabled: при сбое фокус остался бы ни на чём.
  const read = () =>
    !pending &&
    start(async () => {
      const failed = 'Не удалось сохранить отметку. Попробуйте ещё раз.'
      const result = await safeAction(readMoves(ids), failed)
      if (result.ok) onRead()
      else toast.error(result.error ?? failed)
    })
  return (
    <button
      type="button"
      onClick={read}
      aria-disabled={pending}
      className="shrink-0 text-xs font-semibold text-indigo-600 hover:underline focus-ring aria-disabled:opacity-60"
    >
      {pending ? 'Сохраняем…' : 'Понятно'}
    </button>
  )
}
