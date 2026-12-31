import { getCurrentUser } from '@/lib/auth'
import { availability } from '@/lib/data/availability'
import { can } from '@/lib/roles'

/** Форма заказа с запасом: в ней не больше 20 позиций и 100 публикаций. */
const MAX_BODY = 200_000

const answer = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store' },
  })

/**
 * Свободны ли места, которые назначили в форме заказа. Только читает. Отдельный
 * маршрут, а не серверное действие: действия Next отправляет по одному, и
 * медленная проверка задержала бы отправку самого заказа.
 */
export async function POST(request: Request) {
  const user = await getCurrentUser()
  if (!user) return answer({ error: 'Нужен вход' }, 401)
  if (!can(user, 'orders.write')) return answer({ error: 'Нет доступа' }, 403)

  const raw = await request.text()
  if (raw.length > MAX_BODY || !isList(raw)) {
    return answer({ error: 'Неверный запрос' }, 400)
  }
  return answer(await availability(raw))
}

function isList(raw: string) {
  try {
    return Array.isArray(JSON.parse(raw))
  } catch {
    return false
  }
}
