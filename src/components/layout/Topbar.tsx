'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, LogOut } from 'lucide-react'
import { useSessionUser } from '@/components/session/SessionProvider'
import { logout } from '@/app/actions/auth'
import { cn } from '@/lib/cn'
import { initials } from '@/lib/format'
import { ROLE_INFO } from '@/lib/roles'

/** Площадка, на которой работает кабинет. */
const WORKSPACE = 'Daryo.uz'

/** Белая полоса над страницей: площадка, колокольчик и профиль. */
export function Topbar({
  bell,
  roleSwitch,
}: {
  /** Колокольчик — только у тех, кому есть что разбирать. */
  bell?: ReactNode
  /** «Роль (демо)» — только у администратора. */
  roleSwitch?: ReactNode
}) {
  const user = useSessionUser()
  const [menu, setMenu] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!menu) return
    const outside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setMenu(false)
    }
    // На документе: после клика по тексту меню фокус уже не внутри него.
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setMenu(false)
      trigger.current?.focus()
    }
    document.addEventListener('mousedown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('mousedown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [menu])

  const title = user?.name ?? ''
  const subtitle = user
    ? `${user.isAgency ? 'Агентство' : ROLE_INFO[user.role].label} · ${user.login}`
    : ''

  return (
    <header className="sticky top-0 z-40 border-b border-line bg-surface text-ink print:hidden">
      <div className="flex h-[59px] items-stretch gap-3 px-4 sm:px-7 side:h-[67px]">
        <strong className="shrink-0 self-center text-sm font-bold">
          {WORKSPACE}
        </strong>

        {/* Не хватило места — сжимается имя, а не вылезает вся шапка. */}
        <div className="ml-auto flex min-w-0 items-center gap-1">
          {roleSwitch}
          {bell}

          <div
            className="relative min-w-0"
            ref={ref}
            // Ушли клавишей Tab — закрываем. Клик мимо фокуса не даёт: null.
            onBlur={(e) => {
              const to = e.relatedTarget
              if (to && !e.currentTarget.contains(to)) setMenu(false)
            }}
          >
            <button
              ref={trigger}
              onClick={() => setMenu((v) => !v)}
              aria-expanded={menu}
              aria-label={`Профиль: ${title}`}
              className={cn(
                'flex max-w-full items-center gap-2.5 rounded-md py-1 pl-1 pr-2 transition-colors hover:bg-paper focus-ring',
                menu && 'bg-paper',
              )}
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#dbe9f4] text-sm font-bold text-[#215781]">
                {initials(title)}
              </span>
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
                    className="flex w-full items-center gap-2 border-t border-line px-4 py-3 text-sm font-semibold text-danger transition-colors outline-none hover:bg-danger/6 focus-visible:shadow-[inset_0_0_0_2px_var(--color-indigo-500)]"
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
