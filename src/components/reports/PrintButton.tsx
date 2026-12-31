'use client'

import { useEffect, useRef, useState } from 'react'
import { Printer } from 'lucide-react'
import { Button } from '@/components/ui/Button'

/** Сколько ждать скриншоты: дальше печатаем без тех, что не успели. */
const WAIT_MS = 15_000

/** PDF делает браузер: в окне печати выбирают «Сохранить как PDF». */
export function PrintButton({
  label = 'Сохранить PDF',
  disabled = false,
}: {
  label?: string
  disabled?: boolean
}) {
  const [waiting, setWaiting] = useState(false)
  // Пока ждали скриншоты, отчёт могли сменить: печатать уже не то.
  const live = useRef(false)
  useEffect(() => {
    live.current = !disabled
    return () => {
      live.current = false
    }
  }, [disabled])
  const print = async () => {
    setWaiting(true)
    await Promise.race([
      Promise.allSettled([...document.images].map((img) => img.decode())),
      new Promise((done) => setTimeout(done, WAIT_MS)),
    ])
    setWaiting(false)
    if (live.current) window.print()
  }
  return (
    <Button
      size="sm"
      onClick={print}
      disabled={waiting || disabled}
      className="print:hidden"
    >
      <Printer size={15} aria-hidden="true" />
      {waiting ? 'Загружаем скриншоты…' : label}
    </Button>
  )
}
