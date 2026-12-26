import {
  AlarmClock,
  CalendarOff,
  Coins,
  Hourglass,
  PiggyBank,
  Wallet,
} from 'lucide-react'
import { Kpi } from '@/components/orders/Kpi'
import type { Totals } from '@/lib/finance'
import { formatSum } from '@/lib/forms'

/** Плитки сводки и договора. */
export function MoneyTiles({ totals: t }: { totals: Totals }) {
  return (
    <div className="grid gap-2 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
      <Kpi
        icon={Coins}
        label="Начислено"
        value={formatSum(t.total)}
        note={
          t.requests > 0
            ? `из них заявки ${formatSum(t.requests)}`
            : 'публикации и услуги'
        }
      />
      <Kpi
        icon={Wallet}
        label="Оплачено"
        value={formatSum(t.paid)}
        note="зачтено на публикации и услуги"
      />
      <Kpi
        icon={Hourglass}
        label="Осталось"
        value={formatSum(t.left)}
        note="переплата одной строки не гасит долг другой"
      />
      <Kpi
        icon={AlarmClock}
        label="Просрочено"
        value={formatSum(t.late)}
        note={
          t.late > 0
            ? `самой давней просрочке ${t.lateDays} дн.`
            : 'без заявок и невышедших публикаций'
        }
        alert={t.late > 0}
      />
      <Kpi
        icon={CalendarOff}
        label="Без срока"
        value={formatSum(t.undated)}
        note="дата оплаты не указана или прошла до брони"
      />
      <Kpi
        icon={PiggyBank}
        label="Аванс"
        value={formatSum(t.advance)}
        note="поступило, но ещё не зачтено"
      />
    </div>
  )
}
