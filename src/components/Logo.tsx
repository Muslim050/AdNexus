import { cn } from '@/lib/cn'

export interface LogoProps {
  /** Кегль названия. */
  size?: number
  /** На тёмном меню — надпись светлая. */
  inverted?: boolean
  className?: string
}

/** Название платформы, как в прототипе: «MEDIA ADS» с голубой точкой. */
export function Logo({ size = 23, inverted = false, className }: LogoProps) {
  return (
    <span className={cn('flex flex-col', className)}>
      <span
        className={cn(
          'whitespace-nowrap font-extrabold leading-tight tracking-[0.04em]',
          inverted ? 'text-white' : 'text-ink',
        )}
        style={{ fontSize: size }}
      >
        MEDIA ADS
        <span
          aria-hidden="true"
          className={inverted ? 'text-lime-300' : 'text-indigo-500'}
        >
          .
        </span>
      </span>
      <span
        className={cn(
          'whitespace-nowrap text-xs',
          inverted ? 'text-white/65' : 'text-ink-muted',
        )}
      >
        Advertising operations
      </span>
    </span>
  )
}
