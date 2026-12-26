import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { redirect } from 'next/navigation'
import type { FormState } from './forms'
import { safeAction } from './safeAction'

const FAILED = 'Не удалось сохранить. Попробуйте ещё раз.'
const offline = () => new TypeError('Failed to fetch')

describe('safeAction', () => {
  it('ответ сервера отдаёт как есть: успех, ошибка, ошибки полей', async () => {
    const answers: FormState[] = [
      { ok: true, message: 'Внесено' },
      { error: 'Бронь не найдена' },
      { errors: { amount: 'Сумма больше нуля' } },
    ]
    for (const answer of answers) {
      assert.equal(await safeAction(Promise.resolve(answer), FAILED), answer)
    }
  })

  it('нет сети — ошибка вместо исключения', async () => {
    assert.deepEqual(await safeAction(Promise.reject(offline()), FAILED), {
      error: FAILED,
    })
  })

  it('связь оборвалась посреди запроса — та же ошибка', async () => {
    let drop: (err: unknown) => void = () => {}
    const call = new Promise<FormState>((_, reject) => {
      drop = reject
    })
    const result = safeAction(call, FAILED)
    drop(offline())
    assert.deepEqual(await result, { error: FAILED })
  })

  it('редирект пропускает: сессия кончилась — на вход, а не ошибкой', async () => {
    const ended = async (): Promise<FormState> => redirect('/login?ended=1')
    await assert.rejects(safeAction(ended(), FAILED), /NEXT_REDIRECT/)
  })
})
