import { ErrorScreen } from './ErrorScreen'
import { Button } from '@/components/ui/Button'

/** Сбой на странице клиента, а не закрытая ссылка: стоит попробовать ещё раз. */
export const LinkError = ({
  title,
  retry,
}: {
  title: string
  retry: () => void
}) => (
  <ErrorScreen
    full
    code="Ошибка"
    title={title}
    text="Это временный сбой на нашей стороне, ссылка действует. Попробуйте ещё раз через минуту."
    actions={<Button onClick={retry}>Попробовать снова</Button>}
  />
)
