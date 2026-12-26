import { NextResponse, type NextRequest } from 'next/server'
import { HOME } from '@/lib/routes'
import { SESSION_COOKIE, decodeSession } from '@/lib/token'

const PUBLIC =
  /^\/((api\/)?report\/[^/]+\/[^/]+(\/\d+)?|(doc|offer)\/[^/]+\/[^/]+)$/

/**
 * Оптимистичная проверка до рендера: без валидной cookie — на вход,
 * с cookie на странице входа — в кабинет. Это не авторизация: роли и
 * активность пользователя страницы проверяют сами, с базой (lib/auth).
 */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl

  // Серверное действие ждёт ответ действия: вместо него редирект отсюда
  // выглядел бы в форме сбоем сервера. Доступ каждое действие проверяет само
  // (requireRight) и само отправляет на вход. На /api действий нет.
  if (
    request.method === 'POST' &&
    request.headers.has('next-action') &&
    !pathname.startsWith('/api/')
  ) {
    return NextResponse.next()
  }

  // Отчёт и документ клиент открывает без входа: доступ даёт ключ в адресе, его
  // сверяют страница и выдача скриншотов.
  if (PUBLIC.test(pathname)) return NextResponse.next()

  const session = decodeSession(request.cookies.get(SESSION_COOKIE)?.value)
  const onLogin = pathname === '/login'

  if (!session && !onLogin) {
    return NextResponse.redirect(new URL('/login', request.url))
  }
  if (session && onLogin) {
    // Доступ закрыли при живой cookie: убираем её и показываем вход.
    if (request.nextUrl.searchParams.has('ended')) {
      const response = NextResponse.next()
      response.cookies.delete(SESSION_COOKIE)
      return response
    }
    return NextResponse.redirect(new URL(HOME, request.url))
  }
  return NextResponse.next()
}

export const config = {
  // Всё, кроме статики, файлов Next и иконки.
  matcher: [
    '/((?!_next/static|_next/image|icon.svg|favicon.ico|.*\\.[a-z0-9]+$).*)',
  ],
}
