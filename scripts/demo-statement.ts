/**
 * Вымышленная банковская выписка для показа импорта: по строке на каждый
 * случай. Плательщики и счёт придуманы, договор — из базы.
 *
 *   npm run db:demo-statement   собрать scripts/demo/vypiska-demo.xlsx
 *
 * В базу ничего не пишет: файл загружают на странице «Импорт выписки».
 */
import { asc, desc, eq } from 'drizzle-orm'
import writeExcelFile from 'write-excel-file/node'
import { getDb } from '../src/db'
import { contracts, payments } from '../src/db/schema'

const FILE = 'scripts/demo/vypiska-demo.xlsx'
const ACCOUNT = '20208000900000000001'

const ruDay = (iso: string) => iso.split('-').reverse().join('.')

async function main() {
  const db = getDb()
  const [contract] = await db
    .select({ id: contracts.id, number: contracts.number })
    .from(contracts)
    .where(eq(contracts.status, 'active'))
    .orderBy(asc(contracts.number))
    .limit(1)
  if (!contract) throw new Error('В базе нет действующего договора')
  // Внесённое руками — чтобы показать «Похоже на дубль».
  const [manual] = await db
    .select({ amount: payments.amount, paidAt: payments.paidAt })
    .from(payments)
    .where(eq(payments.contractId, contract.id))
    .orderBy(desc(payments.paidAt))
    .limit(1)

  const n = contract.number
  type Line = [
    string,
    string,
    string,
    number | null,
    number | null,
    string,
    string?,
  ]
  const lines: Line[] = [
    [
      '2026-12-21',
      '1041',
      'ООО «Демо Плательщик»',
      null,
      4_500_000,
      `ДЕМО. Оплата по договору № ${n} за размещение рекламы`,
    ],
    [
      '2026-12-21',
      '1042',
      'ООО «Демо Плательщик»',
      null,
      1_250_000.5,
      `ДЕМО. Доплата по дог. ${n}`,
    ],
    [
      '2026-12-22',
      '1043',
      'ООО «Демо Плательщик»',
      null,
      3_000_000,
      `ДЕМО. Предоплата за январь, договор ${n}`,
    ],
    [
      '2026-12-22',
      '1044',
      'ООО «Демо Плательщик»',
      null,
      3_000_000,
      `ДЕМО. Второй платёж на ту же сумму, договор ${n}`,
    ],
    [
      '2026-12-23',
      '1045',
      'ИП Демо Клиент',
      null,
      900_000,
      'ДЕМО. За рекламу по счёту 17',
    ],
    [
      '2026-12-23',
      '1046',
      'ИП Демо Клиент',
      null,
      640_000,
      'ДЕМО. Аванс по договору № Д-000/00',
    ],
    [
      '2026-12-24',
      '1047',
      'АО «Демо Банк»',
      45_000,
      null,
      'ДЕМО. Комиссия за обслуживание счёта',
    ],
    [
      '2026-12-24',
      '1048',
      'ООО «Демо Подрядчик»',
      2_100_000,
      null,
      'ДЕМО. Оплата подрядчику за съёмку',
    ],
    [
      '2026-12-24',
      '1049',
      'Demo Payer Ltd',
      null,
      1_000,
      `ДЕМО. Contract ${n}`,
      'USD',
    ],
    [
      '2026-12-25',
      '1050',
      'ООО «Демо Плательщик»',
      null,
      0,
      `ДЕМО. Отменённый платёж, договор ${n}`,
    ],
  ]
  if (manual) {
    const day = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Tashkent',
    }).format(manual.paidAt)
    lines.push([
      day,
      '1051',
      'ООО «Демо Плательщик»',
      null,
      Number(manual.amount),
      `ДЕМО. Уже внесено руками, договор ${n}`,
    ])
  }

  const cell = (value: string | number | null) =>
    value === null ? null : { value }
  await writeExcelFile([
    [{ value: `Выписка по счёту ${ACCOUNT} (вымышленная)` }],
    [],
    [
      'Дата операции',
      '№ операции',
      'Плательщик',
      'Расход',
      'Приход',
      'Назначение платежа',
      'Валюта',
    ].map((value) => ({ value, fontWeight: 'bold' as const })),
    ...lines.map(
      ([day, ref, payer, debit, credit, purpose, currency = 'UZS']) => [
        cell(ruDay(day)),
        cell(ref),
        cell(payer),
        cell(debit),
        cell(credit),
        cell(purpose),
        cell(currency),
      ],
    ),
  ]).toFile(FILE)
  console.log(`${FILE}: строк ${lines.length}, счёт ${ACCOUNT}`)
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e)
    process.exit(1)
  },
)
