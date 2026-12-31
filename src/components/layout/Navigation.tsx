'use client'

import { useState } from 'react'
import Link, { useLinkStatus } from 'next/link'
import { usePathname } from 'next/navigation'
import { Menu } from 'lucide-react'
import { Logo } from '@/components/Logo'
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/shadcn/popover'
import { useSessionUser } from '@/components/session/SessionProvider'
import { cn } from '@/lib/cn'
import { activeSection, bottomNav, navFor } from '@/lib/nav'
import { HOME } from '@/lib/routes'

/** Разделы, доступные роли текущего пользователя, и открытый сейчас. */
function useNav() {
  const items = navFor(useSessionUser()?.role)
  return { items, current: activeSection(items, usePathname()) }
}

/** Меню слева: держится на месте при прокрутке страницы. */
export function Sidebar() {
  const { items, current } = useNav()
  return (
    <aside className="sticky top-0 hidden h-dvh flex-col overflow-y-auto bg-forest px-3.5 py-6 text-white side:flex print:hidden">
      <Link
        href={items.at(0)?.href ?? HOME}
        className="rounded-md px-2.5 focus-ring"
      >
        <Logo inverted />
      </Link>
      <p
        id="nav-title"
        className="mx-2.5 mb-2 mt-7 whitespace-nowrap text-[10px] font-bold uppercase tracking-[0.03em] text-[#91a5ba] side-wide:tracking-[0.12em]"
      >
        Рабочее пространство
      </p>
      <nav aria-labelledby="nav-title" className="space-y-0.5">
        {items.map((it) => (
          <Link
            key={it.href}
            href={it.href}
            aria-current={it === current ? 'page' : undefined}
            className={cn(
              'flex min-h-[42px] items-center gap-2.5 rounded-md px-2.5 py-2 text-sm font-medium transition-colors focus-ring',
              it === current
                ? 'bg-forest-soft text-white'
                : 'text-[#c3d1e0] hover:bg-forest-soft hover:text-white',
            )}
          >
            <it.icon
              size={19}
              strokeWidth={1.6}
              aria-hidden="true"
              className="shrink-0"
            />
            <span className="min-w-0 flex-1">{it.label}</span>
            <Pending />
          </Link>
        ))}
      </nav>
    </aside>
  )
}

/** Точка мигает, пока раздел открывается, — клик виден сразу. */
function Pending() {
  const { pending } = useLinkStatus()
  return (
    <span
      aria-hidden="true"
      className={cn(
        'h-1.5 w-1.5 shrink-0 rounded-full bg-lime-300',
        pending ? 'motion-safe:animate-pulse' : 'invisible',
      )}
    />
  )
}

const TAB =
  'flex min-h-[46px] min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-md px-1 py-1 text-[10px] font-semibold transition-colors focus-ring'

/** Панель снизу на телефоне: первые разделы и «Ещё» с остальными. */
export function BottomNav() {
  const { items, current } = useNav()
  const [open, setOpen] = useState(false)
  const { shown, more } = bottomNav(items)
  const inMore = !!current && more.includes(current)

  return (
    <nav
      aria-label="Разделы"
      className="fixed inset-x-0 bottom-0 z-40 flex border-t border-line bg-surface px-1 pb-[max(6px,env(safe-area-inset-bottom))] pt-1.5 side:hidden print:hidden"
    >
      {shown.map((it) => (
        <Link
          key={it.href}
          href={it.href}
          aria-current={it === current ? 'page' : undefined}
          className={cn(
            TAB,
            it === current ? 'text-indigo-500' : 'text-ink-muted',
          )}
        >
          <it.icon size={21} strokeWidth={1.6} aria-hidden="true" />
          <span className="max-w-full truncate">{it.label}</span>
        </Link>
      ))}
      {more.length > 0 && (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger
            aria-current={inMore ? 'true' : undefined}
            className={cn(
              TAB,
              inMore || open ? 'text-indigo-500' : 'text-ink-muted',
            )}
          >
            <Menu size={21} strokeWidth={1.6} aria-hidden="true" />
            Ещё
          </PopoverTrigger>
          <PopoverContent
            side="top"
            align="end"
            sideOffset={12}
            className="w-60 gap-0.5 rounded-xl border border-line p-2 shadow-lift ring-0"
          >
            <PopoverTitle className="sr-only">Ещё разделы</PopoverTitle>
            {more.map((it) => (
              <Link
                key={it.href}
                href={it.href}
                onClick={() => setOpen(false)}
                aria-current={it === current ? 'page' : undefined}
                className={cn(
                  'flex min-h-11 items-center gap-3 rounded-md px-3 text-sm font-semibold focus-ring',
                  it === current
                    ? 'bg-indigo-50 text-indigo-500'
                    : 'text-ink hover:bg-paper',
                )}
              >
                <it.icon size={19} strokeWidth={1.6} aria-hidden="true" />
                {it.label}
              </Link>
            ))}
          </PopoverContent>
        </Popover>
      )}
    </nav>
  )
}
