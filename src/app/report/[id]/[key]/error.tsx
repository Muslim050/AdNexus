'use client'

import { ErrorScreen } from '@/components/errors/ErrorScreen'
import { Button } from '@/components/ui/Button'

/** Сбой, а не закрытая ссылка: клиенту стоит попробовать ещё раз. */
export default function ReportError({ retry }: { retry: () => void }) {
  return (
    <ErrorScreen
      full
      code="Ошибка"
      title="Отчёт не открылся"
      text="Это временный сбой на нашей стороне, ссылка действует. Попробуйте ещё раз через минуту."
      actions={<Button onClick={retry}>Попробовать снова</Button>}
    />
  )
}
