import { AsyncLocalStorage } from 'node:async_hooks'
import { SESSION_COOKIE, VIEW_ROLE_COOKIE } from '../../src/lib/token'

/*
  Вместо next/headers: cookie запроса. У каждого вызова своя — параллельные
  действия могут идти от разных людей.
*/
const jar = new AsyncLocalStorage<Map<string, string>>()

export const withSession = <T>(
  value: string,
  run: () => Promise<T>,
  /** Роль из переключателя «Роль (демо)». */
  viewRole?: string,
) =>
  jar.run(
    new Map([
      [SESSION_COOKIE, value],
      ...(viewRole ? ([[VIEW_ROLE_COOKIE, viewRole]] as const) : []),
    ]),
    run,
  )

export const cookies = async () => ({
  get: (name: string) => {
    const value = jar.getStore()?.get(name)
    return value ? { name, value } : undefined
  },
  set: (name: string, value: string) => void jar.getStore()?.set(name, value),
  delete: (name: string) => void jar.getStore()?.delete(name),
})
