import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { describe, it, mock } from 'node:test'
import { NextRequest } from 'next/server'
import { SESSION_COOKIE, SESSION_MAX_AGE, encodeSession } from './lib/token'
import { proxy } from './proxy'

const cookie = `${SESSION_COOKIE}=${encodeSession({ sub: 'u1', role: 'admin' })}`

/** Куда proxy отправил запрос; null — пропустил дальше. */
function target(
  path: string,
  {
    method = 'GET',
    headers = {},
  }: { method?: string; headers?: HeadersInit } = {},
) {
  const response = proxy(
    new NextRequest(`https://adnexus.test${path}`, { method, headers }),
  )
  const location = response.headers.get('location')
  return location && new URL(location).pathname
}

describe('proxy', () => {
  it('без сессии страницы и API ведут на вход', () => {
    assert.equal(target('/calendar'), '/login')
    assert.equal(target('/api/files/upload', { method: 'POST' }), '/login')
    assert.equal(target('/login'), null)
  })

  it('без сессии открыт только отчёт клиенту и его скриншоты', () => {
    for (const open of ['/report/a/b', '/api/report/a/b/0']) {
      assert.equal(target(open), null)
      assert.equal(target(open, { headers: { cookie } }), null)
    }
    for (const closed of [
      '/report',
      '/report/a',
      '/report/a/b/c',
      '/reports/a/b',
      '/api/report/a/b/0/1',
      '/api/files/report/a/b',
      '/orders/report/a/b',
      '/api/files',
    ]) {
      assert.equal(target(closed), '/login', closed)
    }
  })

  it('с сессией вход ведёт в кабинет', () => {
    assert.equal(target('/calendar', { headers: { cookie } }), null)
    assert.equal(target('/login', { headers: { cookie } }), '/calendar')
  })

  it('поддельная cookie — как без сессии', () => {
    const headers = { cookie: `${cookie}x` }
    assert.equal(target('/calendar', { headers }), '/login')
  })

  it('истёкшая cookie — как без сессии', () => {
    const now = Date.now()
    mock.timers.enable({ apis: ['Date'], now })
    try {
      mock.timers.setTime(now + (SESSION_MAX_AGE - 60) * 1000)
      assert.equal(target('/calendar', { headers: { cookie } }), null)
      mock.timers.setTime(now + (SESSION_MAX_AGE + 60) * 1000)
      assert.equal(target('/calendar', { headers: { cookie } }), '/login')
    } finally {
      mock.timers.reset()
    }
  })

  it('серверное действие без сессии пропускает: на вход отправит оно само', () => {
    const headers = { 'next-action': 'abc' }
    assert.equal(target('/calendar', { method: 'POST', headers }), null)
  })

  it('вход из старой вкладки, когда сессия уже есть, доходит до действия', () => {
    const headers = { cookie, 'next-action': 'abc' }
    assert.equal(target('/login', { method: 'POST', headers }), null)
  })

  it('на API заголовок действия не действует: действий там нет', () => {
    const headers = { 'next-action': 'abc' }
    assert.equal(
      target('/api/files/upload', { method: 'POST', headers }),
      '/login',
    )
  })

  it('заголовок действия без POST ничего не открывает', () => {
    const headers = { 'next-action': 'abc' }
    assert.equal(target('/calendar', { headers }), '/login')
  })
})

describe('серверные действия', () => {
  // proxy их пропускает, поэтому доступ держится только на первой строке.
  const PUBLIC = ['login', 'logout']
  const dir = new URL('./app/actions/', import.meta.url)
  const actions = readdirSync(dir).flatMap((file) =>
    readFileSync(new URL(file, dir), 'utf8')
      .split(/^export async function /m)
      .slice(1)
      .map((code) => ({
        name: code.slice(0, code.indexOf('(')),
        // Первая строка тела: после `{` в конце строки с типом ответа.
        first: code
          .slice(code.search(/\{\n/) + 1)
          .trim()
          .split('\n')[0],
      })),
  )

  it('каждое первым делом проверяет роль', () => {
    assert.ok(actions.length > PUBLIC.length)
    const open = actions
      .filter((a) => !/^(const \w+ = )?await requireRole\(/.test(a.first))
      .map((a) => a.name)
    assert.deepEqual(open.sort(), PUBLIC)
  })

  it('менять могут admin и manager, другие роли — только где названы', () => {
    // Наблюдатель (STAFF, ROLES) ничего не меняет: таких действий нет.
    const EXPECTED: Record<string, string> = {
      createBooking: 'BOOKERS',
      updateBooking: 'BOOKERS',
      deleteBooking: 'BOOKERS',
      uploadMaterial: 'BOOKERS',
      createStaff: 'OWNERS',
      updateStaff: 'OWNERS',
    }
    for (const { name, first } of actions) {
      if (PUBLIC.includes(name)) continue
      const role = first.match(/requireRole\((\w+)\)/)?.[1]
      assert.equal(role, EXPECTED[name] ?? 'EDITORS', name)
    }
  })
})
