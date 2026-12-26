import { get } from '@vercel/blob'
import { and, eq, not, sql } from 'drizzle-orm'
import { getDb } from '@/db'
import {
  bookingFacts,
  bookingMaterials,
  bookings,
  contracts,
  documents,
} from '@/db/schema'
import { getCurrentUser } from '@/lib/auth'
import {
  ownContract,
  visibleBookings,
  visibleContracts,
} from '@/lib/data/clientScope'
import { proofOpen } from '@/lib/data/stats'
import { isShowcase, isStoredPath, opensInline } from '@/lib/files'
import { can, isStaffRole, type SessionUser } from '@/lib/roles'

/**
 * Отдаёт файл из приватного Blob вошедшему пользователю. Сотрудникам — любой,
 * кроме сканов договоров чужих клиентов и документов затрат, рекламодателю — только файлы его
 * договоров, броней и их стыковки.
 *
 *   /api/files?path=contracts/scan-abc.pdf&name=Договор.pdf[&download=1]
 */
export async function GET(request: Request) {
  const user = await getCurrentUser()
  if (!user) return new Response('Нужен вход', { status: 401 })

  const url = new URL(request.url)
  const path = url.searchParams.get('path') ?? ''
  if (!isStoredPath(path)) {
    return new Response('Файл не найден', { status: 404 })
  }

  // Документ затрат говорит о себестоимости, даже если путь кто-то переслал.
  if (path.startsWith('costs/') && !can(user, 'costs.read')) {
    return new Response('Нет доступа', { status: 403 })
  }

  // Клиенту — только файлы его договоров и публикаций, которые он видит.
  if (
    !isStaffRole(user.role) &&
    // Превью форматов и логотипы — витрина, их видит любой вошедший.
    !isShowcase(path) &&
    !(await ownsFile(user, path))
  ) {
    return new Response('Нет доступа', { status: 403 })
  }

  // Скан чужого договора — это его условия и суммы.
  if (
    isStaffRole(user.role) &&
    path.startsWith('contracts/') &&
    (await foreignContract(user, path))
  ) {
    return new Response('Нет доступа', { status: 403 })
  }

  // Подписанный документ чужого клиента — тоже.
  if (path.startsWith('documents/') && (await foreignDocument(user, path))) {
    return new Response('Нет доступа', { status: 403 })
  }

  // Плееру нужны куски файла: без Range Safari видео не играет, а Chrome
  // не перематывает.
  const range = request.headers.get('range')
  const result = await get(path, {
    access: 'private',
    headers: range ? { range } : undefined,
  })
  if (!result || result.statusCode !== 200) {
    return new Response('Файл не найден', { status: 404 })
  }

  const name = (url.searchParams.get('name') || path.split('/').pop() || 'file')
    .replace(/[\r\n"]/g, '')
    .slice(0, 255)
  const contentType = result.blob.contentType || 'application/octet-stream'
  const disposition =
    url.searchParams.get('download') || !opensInline(contentType)
      ? 'attachment'
      : 'inline'

  const contentRange = result.headers.get('content-range')
  const length = contentRange
    ? result.headers.get('content-length')
    : String(result.blob.size)

  return new Response(result.stream, {
    status: contentRange ? 206 : 200,
    headers: {
      'Content-Type': contentType,
      ...(length ? { 'Content-Length': length } : {}),
      ...(contentRange ? { 'Content-Range': contentRange } : {}),
      'Accept-Ranges': 'bytes',
      // Имя в UTF-8 — кириллица в названии файла не ломается.
      'Content-Disposition': `${disposition}; filename="file"; filename*=UTF-8''${encodeURIComponent(name)}`,
      // Имя файла в Blob уникально, поэтому витрину браузер может хранить.
      'Cache-Control': isShowcase(path)
        ? 'private, max-age=86400, immutable'
        : 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}

/** Файл договора, который сотруднику не виден. */
async function foreignContract(user: SessionUser, path: string) {
  if (!can(user, 'money.read')) return true
  const visible = visibleContracts(user)
  if (!visible) return false
  const [found] = await getDb()
    .select({ id: contracts.id })
    .from(contracts)
    .where(and(sql`${contracts.file}->>'pathname' = ${path}`, not(visible)))
    .limit(1)
  return !!found
}

/** Скан документа, который человеку не виден. */
async function foreignDocument(user: SessionUser, path: string) {
  if (!can(user, 'documents.read')) return true
  const visible = ownContract(documents.contractId, user, 'documents.read')
  if (!visible) return false
  const [found] = await getDb()
    .select({ id: documents.id })
    .from(documents)
    .where(and(sql`${documents.file}->>'pathname' = ${path}`, not(visible)))
    .limit(1)
  return !!found
}

async function ownsFile(user: SessionUser, path: string) {
  const theirs = visibleBookings(user)
  const db = getDb()
  const [contract] = await db
    .select({ id: contracts.id })
    .from(contracts)
    .where(
      and(
        visibleContracts(user),
        sql`${contracts.file}->>'pathname' = ${path}`,
      ),
    )
    .limit(1)
  if (contract) return true
  const [booking] = await db
    .select({ id: bookings.id })
    .from(bookings)
    .where(and(theirs, sql`${bookings.file}->>'pathname' = ${path}`))
    .limit(1)
  if (booking) return true
  // Прошлые версии материала его броней.
  const [material] = await db
    .select({ id: bookingMaterials.id })
    .from(bookingMaterials)
    .innerJoin(bookings, eq(bookings.id, bookingMaterials.bookingId))
    .where(and(theirs, sql`${bookingMaterials.file}->>'pathname' = ${path}`))
    .limit(1)
  if (material) return true
  const [fact] = await db
    .select({ id: bookingFacts.bookingId })
    .from(bookingFacts)
    .innerJoin(bookings, eq(bookings.id, bookingFacts.bookingId))
    .where(
      and(
        theirs,
        sql`${bookingFacts.screenshot}->>'pathname' = ${path}`,
        proofOpen,
      ),
    )
    .limit(1)
  return Boolean(fact)
}
