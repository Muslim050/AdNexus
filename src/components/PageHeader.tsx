import type { ReactNode } from 'react'

/**
 * Заголовок раздела, как в прототипе: служебная строка, название, пояснение и
 * действия справа.
 */
export function PageHeader({
  title,
  subtitle,
  children,
}: {
  title?: ReactNode
  subtitle?: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="mb-6 shrink-0">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <p className="eyebrow mb-1.5 text-ink-muted">
            Операционное пространство
          </p>
          {title && (
            <h1 className="font-display text-display-md font-bold text-ink sm:text-display-lg">
              {title}
            </h1>
          )}
          {subtitle && (
            <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-ink-muted">
              {subtitle}
            </p>
          )}
        </div>
        {children && (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {children}
          </div>
        )}
      </div>
    </div>
  )
}
