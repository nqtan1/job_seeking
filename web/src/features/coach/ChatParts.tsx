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
import { useState, type FormEvent, type KeyboardEvent } from 'react'
import { Link } from 'react-router'
import { ConfirmButton } from '@/components/ConfirmButton'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Button } from '@/components/ui/button'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { useJobs } from '@/features/job-search/api'
import { companyOf } from '@/features/job-search/label'
import { useT, type Key } from '@/i18n'
import { LIFT, PANEL_SOFT } from '@/lib/ui'
import { cn } from 'cn'
import { useDeleteConversation } from './api'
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
const card = cn(
  'flex items-center gap-3 rounded-xl border bg-card p-3 text-left text-sm shadow-panel hover:border-primary/40',
  LIFT,
)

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

export function Bubble({ role, children }: { role: 'user' | 'assistant'; children: string }) {
  const user = role === 'user'
  return (
    <div className={cn('flex', user && 'justify-end')}>
      <div
        className={cn(
          'max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed',
          user
            ? 'rounded-br-md bg-primary text-primary-foreground whitespace-pre-wrap'
            : 'border bg-card shadow-panel',
        )}
      >
        {user ? children : <Markdown>{children}</Markdown>}
      </div>
    </div>
  )
}

/** A new chat: what to ask, as a hero card of starters. */
export function ChatHome({ send }: { send: (content: string) => Promise<void> }) {
  const t = useT()
  return (
    <section className={cn(PANEL_SOFT, 'space-y-5 shadow-panel sm:mt-6 sm:p-8')}>
      <div className="flex items-center gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-accent text-primary">
          <Sparkles className="size-5" aria-hidden />
        </span>
        <h2 className="text-xl font-semibold tracking-tight sm:text-2xl">{t('coach.home')}</h2>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {PROMPTS.map(({ icon: Icon, key }) => (
          <button
            key={key}
            className={card}
            onClick={() => void send(t(`coach.prompt.${key}.send` as Key))}
          >
            <Icon className="size-4 shrink-0 text-primary" aria-hidden />
            {t(`coach.prompt.${key}` as Key)}
          </button>
        ))}
        {LINKS.map(({ icon: Icon, key, to }) => (
          <Link key={key} to={to} className={card}>
            <Icon className="size-4 shrink-0 text-primary" aria-hidden />
            {t(`coach.link.${key}` as Key)}
          </Link>
        ))}
      </div>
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
        <span className="inline-flex min-w-0 items-center gap-1.5 rounded-full border bg-background py-0.5 pr-0.5 pl-2.5">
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

/** The message box: text, the job in focus underneath, send (or stop while a reply streams). */
export function Composer(props: {
  text: string
  setText: (text: string) => void
  pending: boolean
  send: (content: string) => Promise<void>
  onStop: () => void
  focus: Focus
}) {
  const t = useT()
  const { text, setText, pending, send, onStop } = props
  const submit = (e: FormEvent) => {
    e.preventDefault()
    void send(text)
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      void send(text)
    }
  }
  return (
    <form onSubmit={submit} className="shrink-0 bg-background px-4 pt-2 pb-4">
      <div className="mx-auto max-w-3xl rounded-2xl border bg-card p-2 shadow-panel focus-within:ring-3 focus-within:ring-ring/40">
        <textarea
          aria-label={t('coach.message_aria')}
          aria-describedby="coach-hint"
          rows={1}
          value={text}
          maxLength={MAX_MESSAGE}
          placeholder={t('coach.placeholder')}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKey}
          className="max-h-40 min-h-10 w-full resize-none bg-transparent px-2 py-1.5 text-sm outline-none [field-sizing:content]"
        />
        <div className="flex items-center gap-2 px-1">
          <div className="min-w-0 flex-1">
            <JobFocus {...props.focus} disabled={props.focus.disabled || pending} />
          </div>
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
            <Button type="submit" size="icon" aria-label={t('coach.send')} disabled={!text.trim()}>
              <SendHorizontal />
            </Button>
          )}
        </div>
      </div>
      <p id="coach-hint" className="mx-auto mt-1.5 max-w-3xl px-2 text-xs text-muted-foreground">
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
        label={
          <>
            <Trash2 /> {t('coach.delete')}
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
