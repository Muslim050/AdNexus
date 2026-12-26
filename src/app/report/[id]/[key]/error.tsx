'use client'

import { LinkError } from '@/components/errors/LinkError'

export default function ReportError({ retry }: { retry: () => void }) {
  return <LinkError title="Отчёт не открылся" retry={retry} />
}
