import { Suspense } from 'react'
import type { Metadata } from 'next'
import { DocumentPage } from '@/components/documents/DocumentPage'
import { ErrorScreen } from '@/components/errors/ErrorScreen'
import { Loader } from '@/components/ui/Loader'
import { openedDocument } from '@/lib/data/documents'

// Клиента и номер в заголовок не ставим: его видно в истории и превью ссылки.
export const metadata: Metadata = {
  title: 'Документ',
  description: 'Документ по размещению рекламы',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
}

/** Счёт, акт или спецификация: клиент открывает по ссылке без входа. */
export default function Page({ params }: PageProps<'/doc/[id]/[key]'>) {
  return (
    <Suspense fallback={<Loader full />}>
      <Document params={params} />
    </Suspense>
  )
}

async function Document({
  params,
}: Pick<PageProps<'/doc/[id]/[key]'>, 'params'>) {
  const { id, key } = await params
  const doc = await openedDocument(id, key)
  if (!doc) {
    return (
      <ErrorScreen
        full
        code="Документ"
        title="Ссылка не действует"
        text="Срок ссылки вышел, документ аннулировали или в адресе опечатка. Попросите у менеджера новую."
        actions={null}
      />
    )
  }
  return <DocumentPage doc={doc} />
}
