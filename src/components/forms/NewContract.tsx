'use client'

import { FileText, Pencil } from 'lucide-react'
import { createContract, updateContract } from '@/app/actions/contracts'
import { DatePicker } from '@/components/ui/DatePicker'
import { Field, Input } from '@/components/ui/Field'
import { FileDrop } from '@/components/ui/FileDrop'
import { SelectField } from '@/components/ui/SelectField'
import type { ContractStatus } from '@/db/schema'
import { CONTRACT_STATUS } from '@/lib/contracts'
import type { AdvertiserKind } from '@/lib/advertisers'
import type { AttachedFile } from '@/lib/files'
import type { FormState } from '@/lib/forms'
import { CreateDrawer, FormDrawer } from './CreateDrawer'

interface AdvertiserOption {
  id: string
  kind: AdvertiserKind
  name: string
  legalName: string
}

export interface ContractInitial {
  id: string
  advertiserId: string
  advertiserKind: AdvertiserKind
  advertiserName: string
  number: string
  campaignName: string
  startDate: string | null
  endDate: string | null
  paymentDate: string | null
  status: ContractStatus
  discount: string
  prepayPercent: string
  file: AttachedFile | null
}

export function NewContract({
  advertisers,
}: {
  advertisers: AdvertiserOption[]
}) {
  return (
    <CreateDrawer
      label="Добавить договор"
      title="Новый договор"
      description="Из договора потом создаются заказы и брони слотов."
      icon={FileText}
      action={createContract}
      submitLabel="Добавить договор"
      disabled={advertisers.length === 0}
      disabledHint="Сначала добавьте рекламодателя"
    >
      {(state) => <ContractFields state={state} advertisers={advertisers} />}
    </CreateDrawer>
  )
}

/** Правка договора; открытием управляет карточка договора. */
export function EditContractDrawer({
  contract,
  open,
  onClose,
  round,
}: {
  contract: ContractInitial
  open: boolean
  onClose: () => void
  round: number
}) {
  return (
    <FormDrawer
      open={open}
      onClose={onClose}
      round={round}
      title={`Изменить договор № ${contract.number}`}
      description={contract.advertiserName}
      icon={Pencil}
      action={updateContract}
      submitLabel="Сохранить"
    >
      {(state) => <ContractFields state={state} initial={contract} />}
    </FormDrawer>
  )
}

/** Процент «12.50» из базы — в поле как «12,5», ноль — пустым. */
const typed = (percent = '0') =>
  Number(percent) ? String(Number(percent)).replace('.', ',') : ''

function ContractFields({
  state: { errors },
  advertisers = [],
  initial,
}: {
  state: FormState
  advertisers?: AdvertiserOption[]
  initial?: ContractInitial
}) {
  return (
    <>
      {initial ? (
        // К договору привязаны брони — бренд у него не меняется.
        <Field
          label={
            initial.advertiserKind === 'agency' ? 'Агентство' : 'Рекламодатель'
          }
          hint="Сторона договора не меняется: к нему привязаны брони."
          error={errors?.advertiserId}
        >
          <input
            type="hidden"
            name="advertiserId"
            value={initial.advertiserId}
          />
          <input type="hidden" name="id" value={initial.id} />
          <p className="flex h-11 items-center rounded-md border border-line bg-paper/70 px-3.5 text-sm font-semibold text-ink">
            {initial.advertiserName}
          </p>
        </Field>
      ) : (
        <Field
          label="Рекламодатель или агентство"
          required
          error={errors?.advertiserId}
        >
          <SelectField
            name="advertiserId"
            placeholder="Выберите клиента"
            options={advertisers.map((a) => ({
              value: a.id,
              label: a.name,
              hint:
                [a.kind === 'agency' && 'Агентство', a.legalName]
                  .filter(Boolean)
                  .join(' · ') || undefined,
            }))}
          />
        </Field>
      )}
      <div className="grid gap-5 sm:grid-cols-[1fr_140px]">
        <Field
          label="Номер договора"
          required
          hint="Уникален по всей базе."
          error={errors?.number}
        >
          <Input name="number" defaultValue={initial?.number} />
        </Field>
        <Field
          label="Скидка, %"
          hint={initial ? 'Для новых броней.' : undefined}
          error={errors?.discount}
        >
          <Input
            name="discount"
            inputMode="decimal"
            placeholder="0"
            defaultValue={typed(initial?.discount)}
          />
        </Field>
      </div>
      <Field
        label="Рекламная кампания"
        hint="Под какую кампанию заключён договор — подставится в заказ и бронь."
        error={errors?.campaignName}
      >
        <Input name="campaignName" defaultValue={initial?.campaignName} />
      </Field>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Начало" error={errors?.startDate}>
          <DatePicker
            name="startDate"
            defaultValue={initial?.startDate ?? ''}
            clearable
          />
        </Field>
        <Field label="Окончание" error={errors?.endDate}>
          <DatePicker
            name="endDate"
            defaultValue={initial?.endDate ?? ''}
            clearable
          />
        </Field>
      </div>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Сроки оплаты" error={errors?.paymentDate}>
          <DatePicker
            name="paymentDate"
            defaultValue={initial?.paymentDate ?? ''}
            clearable
          />
        </Field>
        <Field
          label="Предоплата, %"
          hint="Столько нужно зачесть до выхода. 0 — оплата по сроку."
          error={errors?.prepayPercent}
        >
          <Input
            name="prepayPercent"
            inputMode="decimal"
            placeholder="0"
            defaultValue={typed(initial?.prepayPercent)}
          />
        </Field>
      </div>
      <Field label="Статус договора" error={errors?.status}>
        <SelectField
          name="status"
          defaultValue={initial?.status ?? 'active'}
          options={Object.entries(CONTRACT_STATUS).map(([value, s]) => ({
            value,
            label: s.label,
          }))}
        />
      </Field>
      <Field group label="Файл договора" error={errors?.file}>
        <FileDrop
          name="file"
          folder="contracts"
          defaultValue={initial?.file ?? null}
        />
      </Field>
    </>
  )
}
