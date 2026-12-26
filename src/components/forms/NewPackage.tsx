'use client'

import { useState } from 'react'
import { Package, Pencil } from 'lucide-react'
import { createPackage, updatePackage } from '@/app/actions/packages'
import { Button } from '@/components/ui/Button'
import { CreateDrawer, FormDrawer } from './CreateDrawer'
import {
  PackageFields,
  type PackageFormat,
  type PackageInitial,
} from './PackageFields'

interface Shared {
  formats: PackageFormat[]
  today: string
}

export function NewPackage(shared: Shared) {
  return (
    <CreateDrawer
      label="Добавить пакет"
      title="Новый пакет"
      description="Несколько позиций прайса по одной цене."
      icon={Package}
      action={createPackage}
      submitLabel="Добавить пакет"
    >
      {(state) => <PackageFields state={state} {...shared} />}
    </CreateDrawer>
  )
}

/** Кнопка «Изменить» и панель правки пакета. */
export function EditPackage({
  pkg,
  ...shared
}: Shared & { pkg: PackageInitial }) {
  const [open, setOpen] = useState(false)
  const [round, setRound] = useState(0)
  return (
    <>
      <Button
        size="sm"
        variant="secondary"
        aria-label={`Изменить пакет ${pkg.name}`}
        onClick={() => {
          setRound((r) => r + 1)
          setOpen(true)
        }}
      >
        <Pencil size={14} />
        Изменить
      </Button>
      <FormDrawer
        open={open}
        onClose={() => setOpen(false)}
        round={round}
        title="Изменить пакет"
        description={pkg.name}
        icon={Pencil}
        action={updatePackage}
        submitLabel="Сохранить"
      >
        {(state) => <PackageFields state={state} initial={pkg} {...shared} />}
      </FormDrawer>
    </>
  )
}
