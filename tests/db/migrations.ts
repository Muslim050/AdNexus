import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after } from 'node:test'
import type { openClient } from './neon'

/** Миграции до `last` включительно — база, какой она была перед следующей. */
export function migrationsUpTo(last: number) {
  const dir = mkdtempSync(join(tmpdir(), 'adn-sql-'))
  cpSync('drizzle', dir, { recursive: true })
  const journal = join(dir, 'meta/_journal.json')
  const all = JSON.parse(readFileSync(journal, 'utf8'))
  all.entries = all.entries.filter((e: { idx: number }) => e.idx <= last)
  writeFileSync(journal, JSON.stringify(all))
  after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

/** Как drizzle-kit: вся миграция — одна транзакция. */
export async function migrate(
  db: Awaited<ReturnType<typeof openClient>>,
  name: string,
) {
  await db.query('begin')
  try {
    const file = readFileSync(`drizzle/${name}.sql`, 'utf8')
    for (const statement of file.split('--> statement-breakpoint')) {
      await db.query(statement)
    }
    await db.query('commit')
  } catch (err) {
    await db.query('rollback')
    throw err
  }
}
