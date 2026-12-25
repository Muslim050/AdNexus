import type { Metadata } from 'next'
import { ClientsPage } from '../ClientsPage'

export const metadata: Metadata = { title: 'Агентства' }

export default function Page() {
  return <ClientsPage kind="agency" />
}
