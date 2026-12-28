import { FileSpreadsheet } from 'lucide-react'
import { EmptyState } from '@/components/ui/EmptyState'
import { Table, Td, Th, Tr } from '@/components/ui/Table'
import type { StatementImport } from '@/lib/data/statements'
import { formatMoment } from '@/lib/dates'
import { solidSum } from '@/lib/forms'

/** Прошлые загрузки: что внесли и что осталось. */
export function StatementHistory({ imports }: { imports: StatementImport[] }) {
  return (
    <section className="space-y-3">
      <h2 className="font-display text-lg font-bold text-ink">
        Последние загрузки
      </h2>
      {imports.length === 0 ? (
        <EmptyState
          icon={FileSpreadsheet}
          title="Выписок ещё не загружали"
          description="Здесь будет видно, какой файл загрузили, кто и сколько поступлений внёс."
        />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Файл</Th>
              <Th>Счёт</Th>
              <Th>Загружен</Th>
              <Th className="text-right">Внесено</Th>
              <Th>Остальные строки</Th>
            </tr>
          </thead>
          <tbody>
            {imports.map((i) => (
              <Tr key={i.id}>
                <Td className="min-w-44 font-semibold text-ink [overflow-wrap:anywhere]">
                  {i.fileName}
                </Td>
                <Td className="font-mono text-[12px] tnum">{i.account}</Td>
                <Td>
                  {formatMoment(i.createdAt)}
                  <span className="block text-xs text-ink-muted">
                    {i.createdBy}
                  </span>
                </Td>
                <Td className="text-right tnum">
                  <span className="font-semibold text-ink">
                    {solidSum(i.amount)}
                  </span>
                  <span className="block text-xs text-ink-muted">
                    строк: {i.imported} из {i.total}
                    {i.removed > 0 && `, потом удалено: ${i.removed}`}
                  </span>
                </Td>
                <Td className="text-xs">{restOf(i) || '—'}</Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
    </section>
  )
}

const restOf = (i: StatementImport) =>
  [
    i.left && `не внесены: ${i.left}`,
    i.done && `уже были: ${i.done}`,
    i.expense && `расходы: ${i.expense}`,
    i.failed && `ошибки: ${i.failed}`,
  ]
    .filter(Boolean)
    .join(', ')
