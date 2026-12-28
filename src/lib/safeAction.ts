import { unstable_rethrow } from 'next/navigation'
import type { FormState } from './forms'

/**
 * Вызов серверного действия из интерфейса: сбой (нет сети, 5xx) возвращает
 * ошибкой, иначе исключение закрыло бы весь раздел вместе с введённым.
 */
export async function safeAction<T extends FormState>(
  call: Promise<T>,
  error: string,
): Promise<T | FormState> {
  try {
    return await call
  } catch (err) {
    // Редирект действия (сессия кончилась) — тоже исключение, его ждёт Next.
    unstable_rethrow(err)
    return { error }
  }
}
