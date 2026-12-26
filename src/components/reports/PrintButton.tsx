'use client'

import { useState } from 'react'
import { Printer } from 'lucide-react'
import { Button } from '@/components/ui/Button'

/** Сколько ждать скриншоты: дальше печатаем без тех, что не успели. */
const WAIT_MS = 15_000

/** PDF делает браузер: в окне печати выбирают «Сохранить как PDF». */
export function PrintButton() {
  const [waiting, setWaiting] = useState(false)
  const print = async () => {
    setWaiting(true)
    await Promise.race([
      Promise.allSettled([...document.images].map((img) => img.decode())),
      new Promise((done) => setTimeout(done, WAIT_MS)),
    ])
    setWaiting(false)
    window.print()
  }
  return (
    <Button
      size="sm"
      onClick={print}
      disabled={waiting}
      className="print:hidden"
    >
      <Printer size={15} aria-hidden="true" />
      {waiting ? 'Загружаем скриншоты…' : 'Сохранить PDF'}
    </Button>
  )
}
