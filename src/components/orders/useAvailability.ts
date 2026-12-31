import { useEffect, useState, useSyncExternalStore } from 'react'
import { slotWatch } from './slotWatch'

/** Свободны ли назначенные места: `body` — из `placesToCheck`. */
export function useAvailability(body: string) {
  const [watch] = useState(() => slotWatch())
  // Очистка отдельно: она нужна при уходе со страницы, а не на каждой правке.
  useEffect(() => () => watch.stop(), [watch])
  useEffect(() => watch.check(body), [watch, body])
  const check = useSyncExternalStore(watch.subscribe, watch.state, watch.state)
  return { check, recheck: watch.retry }
}
