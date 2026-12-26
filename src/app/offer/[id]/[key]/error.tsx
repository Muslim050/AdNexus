'use client'

import { LinkError } from '@/components/errors/LinkError'

export default function OfferError({ retry }: { retry: () => void }) {
  return <LinkError title="Предложение не открылось" retry={retry} />
}
