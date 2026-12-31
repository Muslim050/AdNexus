'use client'

import type { ReactNode } from 'react'
import { usePathname } from 'next/navigation'
import { cn } from '@/lib/cn'
import { Topbar } from './Topbar'
import { BottomNav, Sidebar } from './Navigation'

/**
 * Каркас кабинета, как в прототипе MEDIA ADS: слева тёмное меню, сверху белая
 * полоса с профилем, под ней страница. На телефоне меню — панелью снизу.
 */
export function AppShell({
  children,
  bell,
  roleSwitch,
}: {
  children: ReactNode
  bell?: ReactNode
  roleSwitch?: ReactNode
}) {
  const pathname = usePathname()
  // Календарю с панелями нужна вся ширина, иначе дни недели узкие. На широком
  // экране он занимает ровно окно: прокручивается сетка, а не страница.
  const wide = pathname === '/calendar'

  return (
    <div className="min-h-dvh bg-paper side:grid side:grid-cols-[190px_minmax(0,1fr)] side-wide:grid-cols-[228px_minmax(0,1fr)] print:block print:bg-white">
      <Sidebar />
      <div
        className={cn(
          'flex min-h-dvh min-w-0 flex-col',
          // В низком окне сетке нужна высота — тогда страница прокручивается.
          wide && 'wide:h-dvh wide:min-h-[640px]',
        )}
      >
        <Topbar bell={bell} roleSwitch={roleSwitch} />

        <main
          className={cn(
            'flex-1 px-4 pb-12 pt-6 sm:px-7 print:p-0',
            wide && 'wide:flex wide:min-h-0 wide:flex-col wide:pb-5 wide:pt-6',
          )}
        >
          {/* Без проявления: раздел должен отвечать на клик сразу. */}
          <div
            key={pathname}
            className={cn(
              'mx-auto',
              wide
                ? 'max-w-[1760px] wide:flex wide:min-h-0 wide:w-full wide:flex-1 wide:flex-col'
                : 'max-w-[1444px]',
            )}
          >
            {children}
          </div>
        </main>

        <footer
          className={cn(
            // Снизу на телефоне — место под панель разделов.
            'border-t border-line px-5 pb-24 pt-4 sm:px-8 side:pb-4 print:hidden',
            wide && 'wide:hidden',
          )}
        >
          <div className="eyebrow mx-auto flex max-w-[1444px] flex-wrap items-center justify-between gap-2 text-ink-muted">
            <span>MEDIA ADS · Advertising operations</span>
            <span>Календарь · заказы · каталог</span>
          </div>
        </footer>
      </div>
      <BottomNav />
    </div>
  )
}
