import type { Metadata } from 'next'
import { ClientsPage } from './ClientsPage'

export const metadata: Metadata = { title: 'Рекламодатели и бренды' }

export default function Page() {
  return <ClientsPage kind="brand" />
}
