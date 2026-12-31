'use client'

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useTransition,
  type ReactNode,
} from 'react'
import { usePathname, useRouter } from 'next/navigation'

interface Nav {
  pending: boolean
  /** Меняет названные параметры, пустые убирает; остальные не трогает. */
  go: (changes: Record<string, string>, how: 'push' | 'replace') => void
}

const NavContext = createContext<Nav | null>(null)

/**
 * Адрес «Отчётов» один на предпросмотр и список ссылок. Пока ответ грузится, в
 * адресе ещё прежние параметры, поэтому следующий переход строим от
 * последнего запрошенного: иначе поиск сбросил бы только что выбранный заказ.
 */
export function ReportsNav({ children }: { children: ReactNode }) {
  const router = useRouter()
  const pathname = usePathname()
  const [pending, start] = useTransition()
  const asked = useRef<string | null>(null)
  useEffect(() => {
    if (!pending) asked.current = null
  }, [pending])

  const go: Nav['go'] = (changes, how) => {
    const params = new URLSearchParams(asked.current ?? window.location.search)
    for (const [key, value] of Object.entries(changes)) {
      if (value) params.set(key, value)
      else params.delete(key)
    }
    asked.current = params.toString()
    start(() => router[how](`${pathname}?${params}`, { scroll: false }))
  }
  return <NavContext value={{ pending, go }}>{children}</NavContext>
}

export function useReportsNav() {
  const nav = useContext(NavContext)
  if (!nav) throw new Error('useReportsNav вне ReportsNav')
  return nav
}
