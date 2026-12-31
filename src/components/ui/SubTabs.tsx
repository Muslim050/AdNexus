'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useSessionUser } from '@/components/session/SessionProvider'
import { tabLook } from './tabLook'
import { can, type Right } from '@/lib/roles'

/** Вкладки-указатели внутри раздела: выбранная — голубая. */
export function SubTabs({
  tabs,
  children,
}: {
  /** right — вкладка только тем, у кого есть это право. */
  tabs: { href: string; label: string; count?: number; right?: Right }[]
  /** Справа в той же строке — например, переключатель вида. */
  children?: ReactNode
}) {
  const pathname = usePathname()
  const user = useSessionUser()
  const shown = tabs.filter((t) => !t.right || can(user, t.right))
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <nav className="flex flex-wrap gap-1.5">
        {shown.map((tab) => {
          const active = pathname === tab.href
          return (
            <Link
              key={tab.href}
              href={tab.href}
              aria-current={active ? 'page' : undefined}
              className={tabLook(active)}
            >
              {tab.label}
              {tab.count != null && (
                <span className="text-[11px] tnum">{tab.count}</span>
              )}
            </Link>
          )
        })}
      </nav>
      {children}
    </div>
  )
}
