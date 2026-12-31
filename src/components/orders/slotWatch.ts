/*
  Проверка мест заказа, пока его заполняют. Без React: гонки и сбои проверяет
  slotWatch.test.ts, а форма подписывается через `useAvailability`.
*/

export type CheckState =
  /** Проверять пока нечего: ни одной назначенной даты. */
  | { status: 'idle' }
  | { status: 'checking' }
  /** Не узнали, свободно ли. Это не «свободно». */
  | { status: 'failed' }
  | {
      status: 'done'
      /** Ключи — как у ошибок формы: `slots.3.time`. */
      blocked: Record<string, string>
      /** Сверх правил канала — по ключу публикации. */
      over: Record<string, string>
    }

type Send = (body: string, signal: AbortSignal) => Promise<CheckState>

const isTexts = (value: unknown): value is Record<string, string> =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  Object.values(value).every((v) => typeof v === 'string')

/**
 * Спрашивает сервер. Любой неожиданный ответ — сбой: когда сессия кончилась,
 * вместо ответа приходит страница входа с кодом 200.
 */
export const askServer: Send = async (body, signal) => {
  const response = await fetch('/api/orders/availability', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
    signal,
  })
  if (!response.ok) return { status: 'failed' }
  const answer: unknown = await response.json()
  if (typeof answer !== 'object' || answer === null) return { status: 'failed' }
  const { blocked, over } = answer as { blocked?: unknown; over?: unknown }
  return isTexts(blocked) && isTexts(over)
    ? { status: 'done', blocked, over }
    : { status: 'failed' }
}

/**
 * Следит за набором мест: ждёт паузу во вводе, отменяет прежний запрос и
 * принимает ответ только на последний набор.
 */
export function slotWatch({
  send = askServer,
  delay = 400,
  limit = 15_000,
}: { send?: Send; delay?: number; limit?: number } = {}) {
  let body: string | null = null
  let state: CheckState = { status: 'idle' }
  let current: AbortController | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  const listeners = new Set<() => void>()

  const set = (next: CheckState) => {
    if (next.status === state.status && next.status !== 'done') return
    state = next
    listeners.forEach((listener) => listener())
  }

  const cancel = () => {
    clearTimeout(timer)
    current?.abort()
    current = null
  }

  const ask = async (asked: string, own: AbortController) => {
    let late: ReturnType<typeof setTimeout> | undefined
    const tooLong = new Promise<CheckState>((resolve) => {
      late = setTimeout(() => resolve({ status: 'failed' }), limit)
    })
    const answer = await Promise.race([
      send(asked, own.signal).catch((): CheckState => ({ status: 'failed' })),
      tooLong,
    ])
    clearTimeout(late)
    // Пока ждали, даты сменили или страницу закрыли: ответ уже не о них.
    if (current !== own) return
    cancel()
    set(answer)
  }

  const start = (wait: number) => {
    cancel()
    if (!body) return set({ status: 'idle' })
    const asked = body
    const own = new AbortController()
    current = own
    set({ status: 'checking' })
    timer = setTimeout(() => void ask(asked, own), wait)
  }

  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    state: () => state,
    /** Новый набор мест; '' — проверять нечего. Тот же набор не переспрашиваем. */
    check: (next: string) => {
      if (next === body) return
      body = next
      start(delay)
    },
    /** Спросить о том же ещё раз, без паузы. */
    retry: () => start(0),
    /** Страницу закрыли или скрыли. Вернутся — проверим заново. */
    stop: () => {
      cancel()
      body = null
    },
  }
}
