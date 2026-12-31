import { LEAD_MINUTES } from './deadline'
import { LEADS, ROLE_INFO } from './roles'
import { TIME_ZONE } from './week'

/**
 * Правила площадки для «Настроек». Сами правила — в `deadline.ts` и
 * `materials.ts`; тест сверяет с ними тексты.
 */
export const RULES: { label: string; value: string; note: string }[] = [
  {
    label: 'Часовой пояс',
    value: TIME_ZONE,
    note: 'В нём показаны и считаются все даты и время кабинета.',
  },
  {
    label: 'Стандартный дедлайн',
    value: `${LEAD_MINUTES} минут`,
    note: 'За столько до выхода закрывается обычная бронь.',
  },
  {
    label: 'Срочная бронь',
    value: LEADS.map((role) => ROLE_INFO[role].label).join(', '),
    note: 'После дедлайна, обязательно с причиной. Рекламодатель в это время не бронирует.',
  },
  {
    label: 'Материалы после дедлайна',
    value: 'Согласование разрешено',
    note: 'Пока не отмечено, что публикация вышла. Рекламодатель загружает материал до времени выхода.',
  },
]
