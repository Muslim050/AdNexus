'use client'

import { useState } from 'react'
import { Copy } from 'lucide-react'
import { Button } from './Button'
import { Input } from './Field'
import { useToast } from './Toast'

/** Копирует полный адрес страницы. Буфер недоступен — показывает его полем. */
export function CopyLink({ href }: { href: string }) {
  const toast = useToast()
  const [manual, setManual] = useState('')
  const copy = async () => {
    const link = new URL(href, window.location.origin).href
    try {
      await navigator.clipboard.writeText(link)
      toast.success('Ссылка скопирована')
    } catch {
      setManual(link)
    }
  }
  return manual ? (
    <label className="block space-y-1 text-xs text-ink-muted">
      Скопируйте ссылку вручную
      <Input
        readOnly
        autoFocus
        value={manual}
        onFocus={(e) => e.currentTarget.select()}
      />
    </label>
  ) : (
    <Button size="sm" variant="secondary" onClick={copy}>
      <Copy size={15} aria-hidden="true" />
      Скопировать ссылку
    </Button>
  )
}
