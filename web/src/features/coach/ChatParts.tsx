import {
  Briefcase,
  Check,
  Copy,
  FileText,
  RefreshCw,
  SendHorizontal,
  Sparkles,
  Square,
  Trash2,
  UserRound,
  X,
} from 'lucide-react'
import { cn } from 'cn'
import { useState, type ComponentProps, type FormEvent, type KeyboardEvent } from 'react'
import { Link } from 'react-router'
import { ConfirmButton } from '@/components/ConfirmButton'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ModelPicker } from '@/components/ModelPicker'
import { Kicker } from '@/components/type/Kicker'
import { Button } from '@/components/ui/button'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { useJobs } from '@/features/job-search/api'
import { companyOf } from '@/features/job-search/label'
import { useT, type Key } from '@/i18n'
import { ScopeBar } from '@/features/library/ScopeBar'
import { sendsMessage } from '@/lib/keys'
import type { ModelChoice } from '@/lib/useModelChoice'
import { useDeleteConversation, type Citation } from './api'
import { AttachButton, DraftList } from './Files'
import { useFileDrop, type DraftFiles } from './files'
import { MAX_MESSAGE } from './link'
import { Markdown } from './Markdown'

const PROMPTS = [
  { icon: UserRound, key: 'cv' },
  { icon: Sparkles, key: 'interview' },
  { icon: Briefcase, key: 'first_job' },
  { icon: FileText, key: 'follow_up' },
] as const
const LINKS = [
  { icon: Briefcase, key: 'jobs', to: '/jobs' },
  { icon: FileText, key: 'letters', to: '/letters' },
] as const
const row =
  'flex w-full items-center gap-3 px-1 py-3 text-left text-base transition-colors hover:text-vermilion focus-visible:outline-2 focus-visible:outline-ring'

/** Under an answer: Copy, and Regenerate on the last one; one quiet row. */
export function AnswerTools({ text, onRegenerate }: { text: string; onRegenerate?: () => void }) {
  const t = useT()
  const [done, setDone] = useState(false)
  return (
    <div className="flex gap-1 text-muted-foreground">
      <Button
        size="xs"
        variant="ghost"
        aria-label={t('coach.copy_aria')}
        onClick={() => {
          void navigator.clipboard?.writeText(text).then(() => {
            setDone(true)
            setTimeout(() => setDone(false), 1500)
          })
        }}
      >
        {done ? <Check /> : <Copy />}
        {done ? t('coach.copied') : t('coach.copy')}
      </Button>
      {onRegenerate && (
        <Button size="xs" variant="ghost" onClick={onRegenerate}>
          <RefreshCw />
          {t('coach.regenerate')}
        </Button>
      )}
    </div>
  )
}

/** You: a light right-aligned note. The answer: plain serif prose, markdown kept. */
export function Bubble({
  role,
  children,
  cites,
  onCite,
}: {
  role: 'user' | 'assistant'
  children: string
  cites?: Citation[]
  onCite?: (i: number) => void
}) {
  if (role === 'user')
    return (
      <div className="flex justify-end">
        <p className="max-w-[85%] rounded-2xl rounded-br-sm bg-ink/8 px-4 py-2.5 text-[15px] leading-relaxed break-words whitespace-pre-wrap">
          {children}
        </p>
      </div>
    )
  return (
    <div className="text-base leading-relaxed break-words">
      <Markdown cites={cites} onCite={onCite}>
        {children}
      </Markdown>
    </div>
  )
}

/** A new chat: a greeting and four starters, as ruled rows. */
export function ChatHome({ send }: { send: (content: string) => Promise<void> }) {
  const t = useT()
  return (
    <section className="space-y-4 pt-4 sm:pt-10">
      <div className="space-y-1">
        <Kicker>{t('coach.title')}</Kicker>
        <h2 className="font-display text-3xl leading-tight">{t('coach.home')}</h2>
      </div>
      <div className="divide-y divide-rule border-y border-rule">
        {PROMPTS.map(({ icon: Icon, key }) => (
          <button
            key={key}
            className={row}
            onClick={() => void send(t(`coach.prompt.${key}.send` as Key))}
          >
            <Icon className="size-4 shrink-0 text-vermilion" aria-hidden />
            {t(`coach.prompt.${key}` as Key)}
          </button>
        ))}
      </div>
      <p className="t-ui flex flex-wrap gap-x-5 gap-y-1">
        {LINKS.map(({ icon: Icon, key, to }) => (
          <Link key={key} to={to} className="inline-flex items-center gap-1.5 hover:text-vermilion">
            <Icon className="size-3.5" aria-hidden />
            {t(`coach.link.${key}` as Key)}
          </Link>
        ))}
      </p>
    </section>
  )
}

type Focus = {
  jobId: string | null
  focus?: { title: string | null; company: string | null } | null
  onChange: (jobId: string | null) => void
  disabled?: boolean
}

/** The job the chat is focused on: a chip with a remove action, or a picker to attach one.
 *  ponytail: a native select over the saved jobs (50 max), a searchable picker if needed. */
function JobFocus({ jobId, focus, onChange, disabled }: Focus) {
  const t = useT()
  const list = useJobs().data ?? []
  const found = list.find((j) => j.id === jobId)
  const title = focus?.title ?? found?.data.title
  const company = focus?.company ?? found?.data.company.name
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
      {jobId ? (
        <span className="inline-flex min-w-0 items-center gap-1.5 rounded-full border border-rule bg-paper py-0.5 pr-0.5 pl-2.5">
          <Briefcase className="size-3.5 shrink-0 text-primary" aria-hidden />
          <span className="truncate">
            {t('coach.focus.on')} <strong>{title ?? t('coach.focus.this_job')}</strong>
            {company && ` · ${company}`}
          </span>
          <button
            type="button"
            aria-label={t('coach.focus.remove')}
            disabled={disabled}
            className="rounded-full p-1 hover:bg-accent"
            onClick={() => onChange(null)}
          >
            <X className="size-3.5" />
          </button>
        </span>
      ) : (
        <span className="hidden text-muted-foreground sm:inline">{t('coach.focus.none')}</span>
      )}
      {list.length > 0 && (
        <NativeSelect
          size="sm"
          aria-label={t('coach.focus.select_aria')}
          value=""
          disabled={disabled}
          onChange={(e) => e.target.value && onChange(e.target.value)}
          className="max-w-64 min-w-0 [&_select]:rounded-full [&_select]:bg-background [&_select]:text-xs"
        >
          <NativeSelectOption value="">
            {jobId ? t('coach.focus.switch') : t('coach.focus.choose')}
          </NativeSelectOption>
          {list
            .filter((j) => j.id !== jobId)
            .map((j) => (
              <NativeSelectOption key={j.id} value={j.id}>
                {j.data.title} · {companyOf(j)}
              </NativeSelectOption>
            ))}
        </NativeSelect>
      )}
    </div>
  )
}

/** The message box: files and text, the job in focus underneath, send (or stop while a reply
 *  streams). Files are picked, dropped on the box or pasted;
 *  the person may pick the model that answers. */
export function Composer(props: {
  text: string
  setText: (text: string) => void
  draft: DraftFiles
  pending: boolean
  send: (content: string) => Promise<void>
  onStop: () => void
  focus: Focus
  choice: ModelChoice
  scope?: ComponentProps<typeof ScopeBar> // where the library is searched
}) {
  const t = useT()
  const { text, setText, draft, pending, send, onStop } = props
  const drop = useFileDrop(draft, pending)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    void send(text)
  }
  const onKey = (e: KeyboardEvent) => {
    if (sendsMessage(e)) {
      e.preventDefault()
      void send(text)
    }
  }
  return (
    <form onSubmit={submit} className="flex min-h-0 flex-col bg-paper pt-2 pb-1">
      {/* above the box, and it scrolls when room is short: the box and Send never leave the window */}
      {props.scope && (
        <div className="relative min-h-0 overflow-y-auto px-1 pb-1">
          <ScopeBar {...props.scope} disabled={pending} />
        </div>
      )}
      <div
        {...drop.box}
        className={cn(
          'shrink-0 rounded-lg border border-ink/40 bg-paper p-2 focus-within:ring-3 focus-within:ring-ring/40',
          drop.over && 'border-vermilion bg-sheet',
        )}
      >
        <DraftList draft={draft} disabled={pending} />
        <textarea
          aria-label={t('coach.message_aria')}
          aria-describedby="coach-hint"
          rows={1}
          value={text}
          maxLength={MAX_MESSAGE}
          placeholder={t('coach.placeholder')}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKey}
          onPaste={drop.onPaste}
          className="max-h-40 min-h-10 w-full resize-none bg-transparent px-2 py-1.5 text-base outline-none md:text-sm [field-sizing:content]"
        />
        <div className="flex flex-wrap items-center gap-2 px-1">
          <AttachButton draft={draft} disabled={pending} />
          {/* words or a job need room: in a narrow column the model and Send go on the next line */}
          <div className="min-w-0 flex-1 has-[button,select]:basis-36 sm:basis-36">
            <JobFocus {...props.focus} disabled={props.focus.disabled || pending} />
          </div>
          <div className="ml-auto flex min-w-0 items-center gap-2">
            <ModelPicker choice={props.choice} disabled={pending} />
            {pending ? (
              <Button
                type="button"
                size="icon"
                variant="outline"
                aria-label={t('coach.stop')}
                onClick={onStop}
              >
                <Square />
              </Button>
            ) : (
              <Button
                type="submit"
                size="icon"
                aria-label={t('coach.send')}
                disabled={!text.trim() && !draft.files.length}
              >
                <SendHorizontal />
              </Button>
            )}
          </div>
        </div>
      </div>
      <p
        id="coach-hint"
        className="mt-1.5 shrink-0 px-1 text-xs text-soft max-md:sr-only pointer-coarse:hidden"
      >
        {t('coach.composer_hint')}
      </p>
    </form>
  )
}

/** Two clicks: "Delete chat", then "Confirm delete" (nothing is undone by one stray click). */
export function DeleteChatButton({ id, onDeleted }: { id: string; onDeleted: () => void }) {
  const t = useT()
  const del = useDeleteConversation()
  return (
    <>
      <ConfirmButton
        variant="ghost"
        className="max-md:size-11 max-md:px-0"
        label={
          <>
            <Trash2 /> <span className="max-md:sr-only">{t('coach.delete')}</span>
          </>
        }
        confirmLabel={t('coach.delete.confirm')}
        pendingLabel={t('coach.delete.deleting')}
        cancelLabel={t('coach.delete.cancel')}
        pending={del.isPending}
        onConfirm={() => del.mutate(id, { onSuccess: onDeleted })}
      />
      <ErrorMessage error={del.error} />
    </>
  )
}
