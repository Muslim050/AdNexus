import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Имя пользователя и базы временного Postgres. */
export const PG_USER = 'postgres'

const HINT =
  'Тестам нужен PostgreSQL 14 или новее: команды initdb и postgres в PATH. macOS: brew install postgresql@17 и export PATH="$(brew --prefix postgresql@17)/bin:$PATH"'

// Сообщения и порядок строк — одинаковые на всех машинах.
const env = { ...process.env, LC_ALL: 'C', TZ: 'UTC' }

/**
 * Временный Postgres: своя папка и только unix-сокет в ней, без порта. Поэтому
 * файлы тестов и соседние запуски друг другу не мешают.
 */
export function startServer() {
  // Путь сокета — не длиннее ~100 символов, имя папки короткое.
  const dir = mkdtempSync(join(tmpdir(), 'adn-'))
  const data = join(dir, 'data')
  const remove = () =>
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 })

  // Тест упал, его прервали или закрыли терминал: ни сервер, ни папка не
  // должны остаться. Подписываемся до initdb — папка уже есть.
  let server: ChildProcess | null = null
  const abandon = () => {
    server?.kill('SIGQUIT')
    remove()
  }
  const interrupt = () => process.exit(130)
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const
  process.on('exit', abandon)
  for (const signal of signals) process.on(signal, interrupt)
  const release = () => {
    process.off('exit', abandon)
    for (const signal of signals) process.off(signal, interrupt)
    remove()
  }

  const init = spawnSync(
    'initdb',
    ['-D', data, '-U', PG_USER, '-A', 'trust', '-E', 'UTF8', '--no-sync'],
    { env, encoding: 'utf8' },
  )
  if (init.status !== 0) {
    release()
    throw new Error(`${HINT}\n${init.error?.message ?? init.stderr}`)
  }

  const settings = {
    listen_addresses: '',
    // Имя сокета — по порту, а PGPORT из оболочки его бы сменил.
    port: '5432',
    unix_socket_directories: dir,
    timezone: 'UTC',
    fsync: 'off',
    // Действие зависло на чужой блокировке — тест падает, а не ждёт вечно.
    lock_timeout: '15s',
  }
  const running = spawn(
    'postgres',
    [
      '-D',
      data,
      ...Object.entries(settings).flatMap(([k, v]) => ['-c', `${k}=${v}`]),
    ],
    { env, stdio: ['ignore', 'ignore', 'pipe'] },
  )
  server = running
  let log = ''
  running.stderr.on('data', (chunk) => (log += chunk))
  let failure: Error | null = null
  running.on('error', (err) => (failure = err))
  const exited = new Promise<void>((done) => {
    running.on('exit', () => done())
    running.on('error', () => done())
  })

  return {
    socket: join(dir, '.s.PGSQL.5432'),
    /** Почему сервер не поднялся; null — работает или ещё запускается. */
    problem: () =>
      failure || running.exitCode !== null
        ? `${HINT}\n${failure?.message ?? log}`
        : null,
    async stop() {
      running.kill('SIGINT')
      await exited
      release()
    },
  }
}
