'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, LogOut } from 'lucide-react'
import { Avatar } from '@/components/ui/Avatar'
import { useSessionUser } from '@/components/session/SessionProvider'
import { logout } from '@/app/actions/auth'
import { cn } from '@/lib/cn'
import { ROLE_INFO } from '@/lib/roles'

/** Площадка, на которой работает кабинет. */
const WORKSPACE = 'Daryo.uz'

/** Белая полоса над страницей: площадка, колокольчик и профиль. */
export function Topbar({
  bell,
}: {
  /** Колокольчик — только у тех, кому есть что разбирать. */
  bell?: ReactNode
}) {
  const user = useSessionUser()
  const [menu, setMenu] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setMenu(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [])

  const title = user?.name ?? ''
  const subtitle = user
    ? `${user.isAgency ? 'Агентство' : ROLE_INFO[user.role].label} · ${user.login}`
    : ''

  return (
    <header className="sticky top-0 z-30 border-b border-line bg-surface text-ink print:hidden">
      <div className="flex h-16 items-stretch gap-3 px-4 sm:px-7">
        <strong className="shrink-0 self-center text-sm font-bold">
          {WORKSPACE}
        </strong>

        {/* Не хватило места — сжимается имя, а не вылезает вся шапка. */}
        <div className="ml-auto flex min-w-0 items-center gap-1">
          {bell}

          <div className="relative min-w-0" ref={ref}>
            <button
              onClick={() => setMenu((v) => !v)}
              aria-expanded={menu}
              aria-label={`Профиль: ${title}`}
              className={cn(
                'flex max-w-full items-center gap-2.5 rounded-md py-1 pl-1 pr-2 transition-colors hover:bg-paper focus-ring',
                menu && 'bg-paper',
              )}
            >
              <Avatar name={title} color="#DBE9F4" size="sm" />
              <span className="hidden min-w-0 max-w-[220px] text-left side:block">
                <span className="block truncate text-[12.5px] font-semibold leading-tight">
                  {title}
                </span>
                <span className="block truncate text-[11px] leading-tight text-ink-muted">
                  {subtitle}
                </span>
              </span>
              <ChevronDown
                size={15}
                className={cn(
                  'shrink-0 text-ink-muted transition-transform',
                  menu && 'rotate-180',
                )}
              />
            </button>

            {menu && (
              <div className="absolute right-0 top-[calc(100%+10px)] w-64 overflow-hidden rounded-xl border border-line bg-surface text-ink shadow-lift">
                <div className="px-4 py-3.5">
                  <p className="eyebrow text-ink-muted">Учётная запись</p>
                  <p className="mt-1.5 truncate text-sm font-semibold text-ink">
                    {title}
                  </p>
                  <p className="truncate text-xs text-ink-muted">{subtitle}</p>
                </div>
                <form action={logout}>
                  <button
                    type="submit"
                    className="flex w-full items-center gap-2 border-t border-line px-4 py-3 text-sm font-semibold text-danger transition-colors hover:bg-danger/6"
                  >
                    <LogOut size={15} />
                    Выйти
                  </button>
                </form>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  )
}
