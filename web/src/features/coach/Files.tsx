import { ExternalLink, FileText, Image, Paperclip, Trash2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { lazy, Suspense, useId, useRef } from 'react'
import { cn } from 'cn'
import { ConfirmButton } from '@/components/ConfirmButton'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Skeleton } from '@/components/Skeleton'
import { useT, type Key } from '@/i18n'
import {
  ACCEPT,
  fileSize,
  MAX_FILES,
  useChatFile,
  useRemoveChatFile,
  type ChatFile,
  type DraftFiles,
  type Home,
} from './files'
import type { PaneSet } from './lib'

const PdfView = lazy(() =>
  import('@/components/reader/PdfPages').then((m) => ({ default: m.PdfView })),
)

const CHIP =
  'inline-flex min-h-8 max-w-60 min-w-0 items-center gap-1.5 rounded-full border border-rule bg-paper px-2.5 text-xs'

function Icon({ name, mime }: { name: string; mime: string }) {
  const image = mime.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(name)
  const Mark = image ? Image : FileText
  return <Mark className="size-3.5 shrink-0 text-vermilion" aria-hidden />
}

/** The files of a message, above its words. `onOpen`: shows one beside the chat. */
export function SentFiles({
  files,
  onOpen,
  start,
}: {
  start?: boolean // on the left, under words that are
  files: { id?: string; name: string; mime: string }[]
  onOpen?: (id: string) => void
}) {
  const t = useT()
  if (!files.length) return null
  return (
    <ul
      aria-label={t('coach.files.sent')}
      className={cn('flex flex-wrap gap-1.5', !start && 'justify-end')}
    >
      {files.map((f, i) => (
        <li key={f.id ?? i} className="min-w-0">
          {onOpen && f.id ? (
            <button
              type="button"
              aria-label={t('coach.files.open', { name: f.name })}
              onClick={() => onOpen(f.id!)}
              className={cn(
                CHIP,
                'hover:border-vermilion focus-visible:outline-2 focus-visible:outline-vermilion pointer-coarse:min-h-11',
              )}
            >
              <Icon {...f} />
              <span className="truncate">{f.name}</span>
            </button>
          ) : (
            <span className={CHIP}>
              <Icon {...f} />
              <span className="truncate">{f.name}</span>
            </span>
          )}
        </li>
      ))}
    </ul>
  )
}

/** The files an agent made, as cards under its reply; one opens beside the chat (or over the work). */
export function MadeFiles({ files, onOpen }: { files: ChatFile[]; onOpen: (id: string) => void }) {
  const t = useT()
  if (!files.length) return null
  return (
    <ul aria-label={t('coach.files.made')} className="flex flex-wrap gap-2">
      {files.map((f) => (
        <li key={f.id} className="w-full max-w-80 min-w-0">
          <button
            type="button"
            aria-label={t('coach.files.open', { name: f.name })}
            onClick={() => onOpen(f.id)}
            className="flex w-full items-center gap-3 rounded-lg border border-rule bg-paper p-3 text-left hover:border-vermilion focus-visible:outline-2 focus-visible:outline-vermilion"
          >
            <FileText className="size-6 shrink-0 text-vermilion" aria-hidden />
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold">{f.name}</span>
              <span className="block text-xs text-soft">
                {f.mime === 'application/pdf' ? 'PDF' : 'Word'} · {fileSize(f.size)}
              </span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}

/** The files picked for the next message, and why some were not taken. */
export function DraftList({ draft, disabled }: { draft: DraftFiles; disabled: boolean }) {
  const t = useT()
  return (
    <>
      {draft.files.length > 0 && (
        <ul aria-label={t('coach.files.draft')} className="flex flex-wrap gap-1.5 px-1 pt-1">
          {draft.files.map((f, i) => (
            <li key={`${i}-${f.name}`} className={cn(CHIP, 'pr-0.5')}>
              <Icon name={f.name} mime={f.type} />
              <span className="truncate">{f.name}</span>
              <span className="shrink-0 text-soft">{fileSize(f.size)}</span>
              <button
                type="button"
                aria-label={t('ui.remove', { name: f.name })}
                disabled={disabled}
                onClick={() => draft.remove(f)}
                className="grid size-7 shrink-0 place-items-center rounded-full hover:bg-accent"
              >
                <X className="size-3.5" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div role="status">
        {draft.refused.map((r, i) => (
          <p key={`${i}-${r.name}`} className="px-2 pt-1 text-xs text-destructive">
            {r.name}:{' '}
            {r.code === 'too_many_files'
              ? t('coach.files.too_many', { max: MAX_FILES })
              : t(`err.${r.code}` as Key)}
          </p>
        ))}
      </div>
    </>
  )
}

export function AttachButton({ draft, disabled }: { draft: DraftFiles; disabled: boolean }) {
  const t = useT()
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <input
        ref={input}
        id={id}
        type="file"
        multiple
        accept={ACCEPT}
        aria-label={t('coach.files.attach')}
        disabled={disabled}
        tabIndex={-1}
        className="sr-only"
        onChange={(e) => {
          draft.add([...(e.target.files ?? [])])
          e.target.value = '' // the same file picked again still fires
        }}
      />
      <Button
        type="button"
        size="icon"
        variant="ghost"
        className="size-9 shrink-0 rounded-full pointer-coarse:size-11"
        aria-label={t('coach.files.add')}
        title={t('coach.files.add')}
        disabled={disabled}
        onClick={() => input.current?.click()}
      >
        <Paperclip />
      </Button>
    </>
  )
}

/** The pane's "Files": every file of this chat; the chosen one as the agent sees it. */
export function FilesView({
  chat,
  files,
  chosen,
  set,
}: {
  chat: string
  files: ChatFile[]
  chosen: string
  set: PaneSet
}) {
  const t = useT()
  const file = files.find((f) => f.id === chosen) ?? files.at(-1)
  if (!file) return <p className="t-note">{t('coach.files.none')}</p>
  return (
    <div className="space-y-4">
      <p className="t-note">{t('coach.files.only_here')}</p>
      <ul aria-label={t('coach.files.title')} className="divide-y divide-rule border-y border-rule">
        {files.map((f) => (
          <li key={f.id}>
            <button
              type="button"
              aria-current={f === file || undefined}
              onClick={() => set({ pane: 'files', file: f.id })}
              className={cn(
                't-ui flex min-h-11 w-full items-center gap-2 px-1 py-2 text-left outline-offset-2 hover:bg-sheet focus-visible:outline-2 focus-visible:outline-vermilion',
                f === file && 'bg-sheet font-semibold',
              )}
            >
              <Icon {...f} />
              <span className="min-w-0 flex-1 truncate">{f.name}</span>
              <span className="shrink-0 text-xs font-normal text-soft">
                {f.pages > 1 && `${t('coach.files.pages', { n: f.pages })} · `}
                {fileSize(f.size)}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <FileDetail key={file.id} home={{ chat }} file={file} onGone={() => set({ file: '' })} />
    </div>
  )
}

/** One file as the agent sees it, with its original and "Remove". */
export function FileDetail(p: { home: Home; file: ChatFile; onGone: () => void }) {
  const t = useT()
  const { file } = p
  const detail = useChatFile(p.home, file.id)
  const remove = useRemoveChatFile(p.home)
  const link = detail.data?.url // signed by the API
  const pdf = file.mime === 'application/pdf'
  return (
    <section aria-label={file.name} className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {link && (
          <a
            href={link}
            target="_blank"
            rel="noopener noreferrer"
            className="t-ui inline-flex min-h-7 items-center gap-1 font-semibold text-vermilion underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-vermilion"
          >
            {t('coach.files.open_original')} <ExternalLink className="size-3.5" aria-hidden />
          </a>
        )}
        <span className="ml-auto">
          <ConfirmButton
            variant="ghost"
            label={
              <>
                <Trash2 /> {t('coach.files.remove')}
              </>
            }
            confirmLabel={t('coach.files.remove_confirm')}
            cancelLabel={t('coach.delete.cancel')}
            pending={remove.isPending}
            onConfirm={() => remove.mutate(file.id, { onSuccess: p.onGone })}
          />
        </span>
      </div>
      <ErrorMessage error={remove.error ?? detail.error} />
      {file.truncated && <p className="t-note">{t('coach.files.truncated')}</p>}
      {detail.isPending && <Skeleton className="h-60 w-full" />}
      {link && file.mime.startsWith('image/') && (
        <img src={link} alt={file.name} className="max-h-[70dvh] max-w-full border border-rule" />
      )}
      {link && pdf && (
        <Suspense fallback={<Skeleton className="h-60 w-full" />}>
          <PdfView key={link} url={link} title={file.name} />
        </Suspense>
      )}
      {!pdf && detail.data?.text && (
        <pre
          tabIndex={0}
          aria-label={t('coach.files.text')}
          className="max-h-[70dvh] overflow-auto border border-rule p-3 font-sans text-sm break-words whitespace-pre-wrap"
        >
          {detail.data.text}
        </pre>
      )}
    </section>
  )
}
