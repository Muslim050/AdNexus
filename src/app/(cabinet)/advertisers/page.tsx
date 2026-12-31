import type { Metadata } from 'next'
import { ClientsPage } from './ClientsPage'

export const metadata: Metadata = { title: 'Клиенты' }

export default function Page() {
  return <ClientsPage kind="brand" />
}
