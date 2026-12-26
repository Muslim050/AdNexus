import { AsyncLocalStorage } from 'node:async_hooks'
import { SESSION_COOKIE } from '../../src/lib/token'

/*
  Вместо next/headers: cookie запроса. У каждого вызова своя — параллельные
  действия могут идти от разных людей.
*/
const token = new AsyncLocalStorage<string>()

export const withSession = <T>(value: string, run: () => Promise<T>) =>
  token.run(value, run)

export const cookies = async () => ({
  get: (name: string) => {
    const value = token.getStore()
    return name === SESSION_COOKIE && value ? { name, value } : undefined
  },
})
