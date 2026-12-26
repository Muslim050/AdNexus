'use client'

import { LinkError } from '@/components/errors/LinkError'

export default function DocumentError({ retry }: { retry: () => void }) {
  return <LinkError title="Документ не открылся" retry={retry} />
}
