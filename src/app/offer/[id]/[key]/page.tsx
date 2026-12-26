import { Suspense } from 'react'
import type { Metadata } from 'next'
import { ErrorScreen } from '@/components/errors/ErrorScreen'
import { OfferPage } from '@/components/offers/OfferPage'
import { Loader } from '@/components/ui/Loader'
import { openedOffer } from '@/lib/data/offers'

// Клиента и номер в заголовок не ставим: его видно в истории и превью ссылки.
export const metadata: Metadata = {
  title: 'Коммерческое предложение',
  description: 'Предложение по размещению рекламы',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
}

/** КП: клиент открывает по ссылке без входа. */
export default function Page({ params }: PageProps<'/offer/[id]/[key]'>) {
  return (
    <Suspense fallback={<Loader full />}>
      <Offer params={params} />
    </Suspense>
  )
}

async function Offer({
  params,
}: Pick<PageProps<'/offer/[id]/[key]'>, 'params'>) {
  const { id, key } = await params
  const offer = await openedOffer(id, key)
  if (!offer) {
    return (
      <ErrorScreen
        full
        code="КП"
        title="Ссылка не действует"
        text="Срок ссылки вышел, предложение аннулировали или в адресе опечатка. Попросите у менеджера новую."
        actions={null}
      />
    )
  }
  return <OfferPage offer={offer} />
}
