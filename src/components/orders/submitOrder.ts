import type { FormState } from '@/lib/forms'

/**
 * Что делать с ответом на отправку заказа. Пока сервер думал, человек мог уйти:
 * тогда страницу под ним не меняем, а об итоге говорим уведомлением — форма с
 * введённым уже закрыта.
 */
export async function submitOrder({
  send,
  here,
  toast,
  open,
  reset,
  recheck,
}: {
  send: () => Promise<FormState>
  /** Страница заказа ещё на экране. */
  here: () => boolean
  toast: {
    success: (message: string) => void
    error: (message: string) => void
  }
  /** Карточка заказа; без id — реестр. */
  open: (id: string | undefined) => void
  /** Новая форма с новым ключом: прежняя уже записана. */
  reset: () => void
  recheck: () => void
}): Promise<FormState> {
  const result = await send()
  if (result.ok) {
    toast.success(result.message ?? 'Заказ оформлен')
    if (here()) open(result.id)
    else reset()
    return result
  }
  if (here()) recheck()
  else {
    toast.error(
      `Заказ не оформлен. ${result.error ?? Object.values(result.errors ?? {})[0] ?? ''}`.trim(),
    )
  }
  return result
}
