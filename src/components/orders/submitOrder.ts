import type { FormState } from '@/lib/forms'

/** Ответа нет: заказ мог и записаться. Повтор с этой же формы безопасен. */
export const LOST =
  'Не удалось сохранить. Попробуйте ещё раз: второй заказ не появится.'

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
  /** Остаётся ли человек на странице; спросили об уходе — после ответа. */
  here: () => Promise<boolean>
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
  let result: FormState
  try {
    result = await send()
  } catch (err) {
    // Сервер отправил на вход: на этой странице переход сделает Next, а
    // ушедший с неё иначе не узнал бы, что заказа нет.
    if (!(await here())) {
      toast.error('Заказ не оформлен: нет доступа. Войдите в кабинет заново.')
    }
    throw err
  }
  const stays = await here()
  if (result.ok) {
    toast.success(result.message ?? 'Заказ оформлен')
    if (stays) open(result.id)
    else reset()
    return result
  }
  if (stays) {
    // Без ответа не спрашиваем: заказ мог записаться и сам занять свои места.
    if (result.error !== LOST) recheck()
  } else if (result.error === LOST) {
    // Формы с её ключом уже нет: новая отправка могла бы записать второй заказ.
    toast.error(
      'Не удалось узнать, записан ли заказ. Проверьте список заказов.',
    )
  } else {
    toast.error(
      `Заказ не оформлен. ${result.error ?? Object.values(result.errors ?? {})[0] ?? ''}`.trim(),
    )
  }
  return result
}
