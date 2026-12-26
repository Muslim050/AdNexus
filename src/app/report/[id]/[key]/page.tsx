import { Suspense } from 'react'
import type { Metadata } from 'next'
import { ErrorScreen } from '@/components/errors/ErrorScreen'
import { ClientReport } from '@/components/reports/ClientReport'
import { Loader } from '@/components/ui/Loader'
import { publicReport } from '@/lib/data/clientReports'

// Название бренда в заголовок не ставим: его видно в истории и превью ссылки.
export const metadata: Metadata = {
  title: 'Отчёт о размещениях',
  description: 'Отчёт о размещениях рекламы',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
}

/** Отчёт клиенту: открывается по ссылке без входа. */
export default function Page({ params }: PageProps<'/report/[id]/[key]'>) {
  return (
    <Suspense fallback={<Loader full />}>
      <Report params={params} />
    </Suspense>
  )
}

async function Report({
  params,
}: Pick<PageProps<'/report/[id]/[key]'>, 'params'>) {
  const { id, key } = await params
  const report = await publicReport(id, key)
  if (!report) {
    return (
      <ErrorScreen
        full
        code="Отчёт"
        title="Ссылка не действует"
        text="Срок ссылки вышел, её закрыли или в адресе опечатка. Попросите у менеджера новую."
        actions={null}
      />
    )
  }
  return (
    <ClientReport
      data={report.data}
      version={report.version}
      filesHref={`/api/report/${id}/${key}`}
    />
  )
}
