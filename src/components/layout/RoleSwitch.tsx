'use client'

import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { ChevronDown } from 'lucide-react'
import { switchRole } from '@/app/actions/auth'
import { useToast } from '@/components/ui/Toast'
import { ROLES, ROLE_INFO, type Role } from '@/lib/roles'

const FAILED = 'Не удалось сменить роль. Попробуйте ещё раз.'

/** «Роль (демо)», как в прототипе: кабинет глазами и с правами другой роли. */
export function RoleSwitch({ role }: { role: Role }) {
  const toast = useToast()
  const select = useRef<HTMLSelectElement>(null)
  const [chosen, setChosen] = useState<Role | null>(null)

  // «Назад» вернул страницу из памяти браузера: на ней прежняя роль.
  useEffect(() => {
    const restored = (e: PageTransitionEvent) => {
      if (e.persisted) window.location.reload()
    }
    window.addEventListener('pageshow', restored)
    return () => window.removeEventListener('pageshow', restored)
  }, [])

  const choose = async (next: Role) => {
    setChosen(next)
    let result: Awaited<ReturnType<typeof switchRole>>
    try {
      result = await switchRole(next)
    } catch {
      result = { error: FAILED }
    }
    if (result.href) {
      // Загружаем заново: на экране и в памяти ещё данные прежней роли.
      window.location.assign(result.href)
      return
    }
    // Выключенный список фокус теряет — возвращаем, когда включится.
    flushSync(() => setChosen(null))
    select.current?.focus()
    toast.error(result.error ?? FAILED)
  }

  return (
    <label className="mr-1 flex min-w-0 items-center gap-2.5">
      <span className="sr-only whitespace-nowrap text-[12.5px] font-bold text-ink-soft side:not-sr-only">
        Роль (демо)
      </span>
      <span className="relative min-w-0">
        <select
          ref={select}
          value={chosen ?? role}
          disabled={chosen !== null}
          onChange={(e) => choose(e.target.value as Role)}
          // 16px на телефоне: с меньшим шрифтом iOS приближает страницу.
          className="h-10 w-full min-w-0 cursor-pointer appearance-none truncate rounded-lg border border-input bg-surface pl-3 pr-8 text-base text-ink focus-ring disabled:cursor-wait disabled:opacity-60 side:w-[215px] side:text-sm"
        >
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_INFO[r].label}
            </option>
          ))}
        </select>
        <ChevronDown
          size={15}
          aria-hidden="true"
          className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-muted"
        />
      </span>
    </label>
  )
}
