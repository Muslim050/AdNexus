import { get } from '@vercel/blob'
import { publicReport } from '@/lib/data/clientReports'
import { opensInline } from '@/lib/files'

/**
 * Скриншот из отчёта клиенту. `file` — номер публикации в снимке: путь к файлу
 * снаружи не принимаем, чужой по этой ссылке не открыть.
 */
export async function GET(
  _request: Request,
  { params }: RouteContext<'/api/report/[id]/[key]/[file]'>,
) {
  const { id, key, file } = await params
  const report = await publicReport(id, key)
  const shot = /^\d{1,3}$/.test(file)
    ? report?.data.publications[Number(file)]?.screenshot
    : null
  const result = shot && (await get(shot.pathname, { access: 'private' }))
  if (!result || result.statusCode !== 200) {
    return new Response('Файл не найден', { status: 404 })
  }
  const type = result.blob.contentType || 'application/octet-stream'
  return new Response(result.stream, {
    headers: {
      'Content-Type': type,
      'Content-Length': String(result.blob.size),
      'Content-Disposition': `${opensInline(type) ? 'inline' : 'attachment'}; filename="file"; filename*=UTF-8''${encodeURIComponent(shot.name)}`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
