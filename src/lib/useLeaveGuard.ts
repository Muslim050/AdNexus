import { useEffect, useState, type RefObject } from 'react'
import { useRouter } from 'next/navigation'
import { useConfirm } from '@/components/ui/Confirm'
import { draftWithin } from './draft'

/** Ссылка, по которой уходят с этой страницы в этой же вкладке. */
export function leavingLink(
  event: Pick<
    MouseEvent,
    | 'defaultPrevented'
    | 'button'
    | 'metaKey'
    | 'ctrlKey'
    | 'shiftKey'
    | 'altKey'
    | 'target'
  >,
  here: Pick<Location, 'origin' | 'pathname' | 'search'>,
): string | null {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  ) {
    return null
  }
  const link = (event.target as Element | null)?.closest?.<HTMLAnchorElement>(
    'a[href]',
  )
  if (
    !link ||
    (link.target && link.target !== '_self') ||
    link.hasAttribute('download') ||
    link.origin !== here.origin ||
    (link.pathname === here.pathname && link.search === here.search)
  ) {
    return null
  }
  return link.pathname + link.search + link.hash
}

/** Остаётся ли человек на странице. Открыт вопрос — ждём, что он ответит. */
export function leaveAnswer() {
  let answer = Promise.resolve(true)
  return {
    /** Спросили; ответ — уходит ли. */
    ask: (leaving: Promise<boolean>) => {
      answer = leaving.then((sure) => !sure)
    },
    staying: () => answer,
  }
}

/**
 * Страница с формой не уходит молча с введёнными данными — как боковая панель.
 * Клик по ссылке спрашивает сам, закрытие вкладки — браузер. Кнопку «Назад»
 * остановить нечем.
 */
export function useLeaveGuard(
  /** Форма или блок с несколькими формами. */
  form: RefObject<HTMLElement | null>,
  { off, body }: { off: boolean; body: string },
) {
  const [answer] = useState(leaveAnswer)
  const confirm = useConfirm()
  const router = useRouter()
  useEffect(() => {
    if (off) return
    const dirty = () => draftWithin(form.current)
    const onUnload = (event: BeforeUnloadEvent) => {
      if (dirty()) event.preventDefault()
    }
    const onClick = async (event: MouseEvent) => {
      const href = leavingLink(event, window.location)
      if (!href || !dirty()) return
      event.preventDefault()
      event.stopPropagation()
      const asked: Promise<boolean> = confirm({
        title: 'Уйти без сохранения?',
        body,
        confirmText: 'Уйти',
      })
      answer.ask(asked)
      if (await asked) router.push(href)
    }
    window.addEventListener('beforeunload', onUnload)
    // Раньше ссылки: она увидит отменённый клик и не перейдёт.
    document.addEventListener('click', onClick, true)
    return () => {
      window.removeEventListener('beforeunload', onUnload)
      document.removeEventListener('click', onClick, true)
    }
  }, [form, off, body, answer, confirm, router])
  return answer.staying
}
