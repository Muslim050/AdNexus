'use client'

import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import Link from 'next/link'
import { ExternalLink, FileText } from 'lucide-react'
import { unsignDocument, voidDocument } from '@/app/actions/documents'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { useConfirm } from '@/components/ui/Confirm'
import { CopyLink } from '@/components/ui/CopyLink'
import { FileLink } from '@/components/ui/FileDrop'
import { useToast } from '@/components/ui/Toast'
import type { DocumentRow } from '@/lib/data/documents'
import { formatMoment } from '@/lib/dates'
import { formatSum, type FormState } from '@/lib/forms'
import { can, type Role } from '@/lib/roles'
import { safeAction } from '@/lib/safeAction'
import { IssueForm, SignForm } from './DocumentForms'
import { DOC_STATE } from './DocumentPage'

/** «Документы» заказа или договора: счета, акты и спецификации. */
export function DocumentsBlock({
  documents,
  issuing,
  role,
}: {
  documents: DocumentRow[]
  /** Заказ, по которому создают; без него — только список (договор). */
  issuing?: { orderId: string; left: number }
  role: Role
}) {
  /** Открытая форма: новый документ, новая версия или скан. */
  const [form, setForm] = useState<
    | { kind: 'issue'; base: DocumentRow | null }
    | { kind: 'sign'; id: string }
    | null
  >(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const canWrite = can({ role }, 'documents.write')
  const close = () => {
    flushSync(() => setForm(null))
    heading.current?.focus()
  }
  /** Строка изменилась: закрываем форму про неё, чужую не трогаем. */
  const changed = (id: string) => {
    flushSync(() =>
      setForm((f) =>
        f && (f.kind === 'sign' ? f.id : f.base?.id) === id ? null : f,
      ),
    )
    // Человек уже в другой форме — фокус не отбираем.
    if (!document.activeElement?.closest('form')) heading.current?.focus()
  }

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2
          ref={heading}
          tabIndex={-1}
          className="font-display text-lg font-bold text-ink outline-none"
        >
          Документы{documents.length > 0 && `: ${documents.length}`}
        </h2>
        {issuing && canWrite && !form && (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setForm({ kind: 'issue', base: null })}
          >
            <FileText size={15} />
            Создать документ
          </Button>
        )}
      </div>
      {issuing && form?.kind === 'issue' && (
        <IssueForm
          key={form.base?.id ?? 'new'}
          {...issuing}
          base={form.base}
          onDone={close}
          onCancel={close}
        />
      )}
      {documents.length === 0 ? (
        <p className="bg-hatch px-4 py-5 text-center text-sm text-ink-muted">
          {issuing
            ? 'Счетов, актов и спецификаций пока нет'
            : 'Документов пока нет. Их создают в карточке заказа'}
        </p>
      ) : (
        <ul className="divide-y divide-line rounded-xl border border-line bg-surface">
          {documents.map((d) => (
            <Document
              key={d.id}
              doc={d}
              withOrder={!issuing}
              canWrite={canWrite}
              signing={form?.kind === 'sign' && form.id === d.id}
              onSign={() => setForm({ kind: 'sign', id: d.id })}
              onReplace={issuing && (() => setForm({ kind: 'issue', base: d }))}
              onChanged={() => changed(d.id)}
              onClose={close}
            />
          ))}
        </ul>
      )}
    </section>
  )
}

function Document({
  doc: d,
  withOrder,
  canWrite,
  signing,
  onSign,
  onReplace,
  onChanged,
  onClose,
}: {
  doc: DocumentRow
  withOrder: boolean
  canWrite: boolean
  signing: boolean
  onSign: () => void
  onReplace?: () => void
  /** Кнопки сменились — фокус переводит список. */
  onChanged: () => void
  onClose: () => void
}) {
  const toast = useToast()
  const confirm = useConfirm()
  const [pending, setPending] = useState(false)
  const state = DOC_STATE[d.state]

  const run = async (
    question: { title: string; body: string; confirmText: string },
    action: () => Promise<FormState>,
  ) => {
    const sure = await confirm({
      ...question,
      description: `${d.title}, версия ${d.version}`,
    })
    if (!sure) return
    setPending(true)
    const failed = 'Не удалось сохранить. Попробуйте ещё раз.'
    const result = await safeAction(action(), failed)
    setPending(false)
    if (result.ok) {
      toast.success(result.message ?? 'Готово')
      onChanged()
    } else toast.error(result.error ?? failed)
  }

  return (
    <li className="space-y-3 px-4 py-3">
      <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div className="min-w-0 space-y-1 text-sm">
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 font-semibold text-ink">
            {d.title}
            {d.version > 1 && `, версия ${d.version}`}
            <Badge tone={state.tone}>{state.label}</Badge>
          </p>
          <p className="text-xs text-ink-muted [overflow-wrap:anywhere]">
            {[
              d.toPay !== null
                ? `к оплате ${formatSum(d.toPay)}`
                : formatSum(d.total),
              `создан ${formatMoment(d.createdAt)}, ${d.createdBy}`,
              d.signedBy && `скан приложил(а) ${d.signedBy}`,
              d.voidedBy && `аннулировал(а) ${d.voidedBy}`,
              d.state !== 'void' &&
                (d.linkLive
                  ? `ссылка до ${formatMoment(d.expiresAt)}`
                  : 'ссылка для клиента закрыта'),
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          {withOrder && d.orderId && (
            <Link
              href={`/orders/plans/${d.orderId}`}
              className="inline-block text-xs font-semibold text-indigo-600 underline-offset-2 hover:underline focus-ring"
            >
              Заказ № {d.order}
            </Link>
          )}
          {d.file && <FileLink file={d.file} />}
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          {d.linkLive && <CopyLink href={d.href} />}
          <a
            href={d.href}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-ink/20 bg-surface px-3.5 text-[12.5px] font-bold text-ink hover:border-ink focus-ring"
          >
            <ExternalLink size={15} aria-hidden="true" />
            Открыть
          </a>
          {canWrite && d.last && d.state !== 'void' && (
            <>
              {!d.file && onReplace && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={onReplace}
                  disabled={pending}
                >
                  Новая версия
                </Button>
              )}
              {d.file ? (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={pending}
                  onClick={() =>
                    run(
                      {
                        title: 'Убрать скан?',
                        body: 'Файл удалится, документ снова станет проектом.',
                        confirmText: 'Убрать',
                      },
                      () => unsignDocument(d.id),
                    )
                  }
                >
                  Убрать скан
                </Button>
              ) : (
                <>
                  {!signing && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={onSign}
                      disabled={pending}
                    >
                      Приложить скан
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={pending}
                    onClick={() =>
                      run(
                        {
                          title: 'Аннулировать документ?',
                          body: 'Клиент больше не откроет его по ссылке. Вернуть нельзя, но можно создать новый.',
                          confirmText: 'Аннулировать',
                        },
                        () => voidDocument(d.id),
                      )
                    }
                  >
                    Аннулировать
                  </Button>
                </>
              )}
            </>
          )}
        </div>
      </div>
      {signing && <SignForm doc={d} onDone={onClose} onCancel={onClose} />}
    </li>
  )
}
