'use client'

import { useState } from 'react'
import { Palette, Pencil } from 'lucide-react'
import { createFormat, updateFormat } from '@/app/actions/formats'
import { Button } from '@/components/ui/Button'
import { CreateDrawer, FormDrawer } from './CreateDrawer'
import {
  FormatFields,
  type FormatInitial,
  type FormatLists,
} from './FormatFields'

export function NewFormat({ lists }: { lists: FormatLists }) {
  return (
    <CreateDrawer
      label="Добавить формат"
      title="Новая позиция"
      description="Формат публикации или услуга: канал, состав и цена."
      icon={Palette}
      action={createFormat}
      submitLabel="Добавить формат"
    >
      {(state) => <FormatFields state={state} lists={lists} />}
    </CreateDrawer>
  )
}

/** Кнопка «Изменить» и панель правки формата. */
export function EditFormat({
  format,
  lists,
}: {
  format: FormatInitial
  lists: FormatLists
}) {
  const [open, setOpen] = useState(false)
  const [round, setRound] = useState(0)
  return (
    <>
      <Button
        size="sm"
        variant="secondary"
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
        title="Изменить формат"
        description={format.name}
        icon={Pencil}
        action={updateFormat}
        submitLabel="Сохранить"
      >
        {(state) => (
          <FormatFields state={state} initial={format} lists={lists} />
        )}
      </FormDrawer>
    </>
  )
}
