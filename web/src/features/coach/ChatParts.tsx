import {
  Briefcase,
  Check,
  Copy,
  FileText,
  Library,
  RefreshCw,
  Sparkles,
  Trash2,
  UserRound,
  Workflow,
} from 'lucide-react'
import { useState, type ComponentProps, type ReactNode } from 'react'
import { Link } from 'react-router'
import { ConfirmButton } from '@/components/ConfirmButton'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Kicker } from '@/components/type/Kicker'
import { Button } from '@/components/ui/button'
import { useJobs } from '@/features/job-search/api'
import { companyOf } from '@/features/job-search/label'
import { useLibraryText } from '@/features/library/messages'
import { ScopePicker, type ScopeBar } from '@/features/library/ScopeBar'
import { useT, type Key } from '@/i18n'
import { useMe } from '@/lib/me'
import type { ModelChoice } from '@/lib/useModelChoice'
import { useChiefText } from './chiefText'
import { useDeleteConversation, type Citation } from './api'
import { plainBlocks } from './blocks'
import type { DraftFiles } from './files'
import { TalkBar, TalkButton, TalkNote } from '@/features/voice/Talk'
import { useVoiceText } from '@/features/voice/messages'
import { useTalk } from '@/features/voice/conversation'
import type { Hearer, Reply } from './turn'
import { MAX_MESSAGE } from './link'
import { Markdown } from './Markdown'
import { MessageField } from './MessageField'
import type { Option } from './Options'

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

/** Under an answer: Copy, Regenerate on the last one, and what the person thinks of it. */
export function AnswerTools({
  text,
  onRegenerate,
  children,
}: {
  text: string
  onRegenerate?: () => void
  children?: ReactNode
}) {
  const t = useT()
  const [done, setDone] = useState(false)
  return (
    <div className="flex flex-wrap gap-1 text-muted-foreground">
      <Button
        size="xs"
        variant="ghost"
        aria-label={t('coach.copy_aria')}
        onClick={() => {
          void navigator.clipboard?.writeText(plainBlocks(text)).then(() => {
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
      {children}
    </div>
  )
}

/** You: a light right-aligned note. The answer: plain serif prose, markdown kept. */
export function Bubble({
  role,
  children,
  cites,
  onCite,
  live,
}: {
  role: 'user' | 'assistant'
  children: string
  cites?: Citation[]
  onCite?: (i: number) => void
  live?: boolean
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
      <Markdown cites={cites} onCite={onCite} live={live}>
        {children}
      </Markdown>
    </div>
  )
}

/** A new chat: a greeting and starters, as ruled rows. `chief`: the Assistant's own chat, which
 *  can also set things up. */
export function ChatHome({
  send,
  chief,
}: {
  send: (content: string) => Promise<void>
  chief?: boolean
}) {
  const t = useT()
  const text = useChiefText()
  const setsUp = !!useMe().data?.chief_enabled && chief
  return (
    <section className="space-y-4 pt-4 sm:pt-10">
      <div className="space-y-1">
        <Kicker>{t('coach.title')}</Kicker>
        <h2 className="font-display text-3xl leading-tight">{t('coach.home')}</h2>
      </div>
      <div className="divide-y divide-rule border-y border-rule">
        {setsUp &&
          (['watch', 'news'] as const).map((key) => (
            <button key={key} className={row} onClick={() => void send(text(`start.${key}.send`))}>
              <Workflow className="size-4 shrink-0 text-vermilion" aria-hidden />
              {text(`start.${key}`)}
            </button>
          ))}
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

/** The job the chat is about. */
function useJobOption({ jobId, focus, onChange }: Focus): Option {
  const t = useT()
  // ponytail: the saved jobs (50 max) in one list, a search box if people keep more
  const jobs = useJobs().data ?? []
  const found = jobs.find((j) => j.id === jobId)
  const title = focus?.title ?? found?.data.title ?? t('coach.focus.this_job')
  const company = focus?.company ?? found?.data.company.name
  const name = company ? `${title} · ${company}` : title
  return {
    id: 'job',
    icon: Briefcase,
    label: t('coach.focus.label'),
    rest: t('coach.focus.label'),
    value: jobId ? name : '',
    clear: () => onChange(null),
    note: jobs.length ? undefined : t('coach.focus.empty'),
    chosen: jobId ?? '',
    onPick: (id) => onChange(id || null),
    items: [
      { id: '', name: t('coach.focus.none') },
      ...jobs.map((j) => ({ id: j.id, name: j.data.title, note: companyOf(j) })),
    ],
  }
}

type Scope = Pick<ComponentProps<typeof ScopeBar>, 'scope' | 'onChange' | 'error'>

/** Where agents search the library (ADR 0081). */
function useScopeOption(p?: Scope): Option | undefined {
  const t = useLibraryText()
  if (!p) return
  const [one, more] = p.scope
  return {
    id: 'scope',
    icon: Library,
    label: t('library.scope.where'),
    rest: t('library.title'),
    value: more
      ? t('library.scope.places', { n: p.scope.length })
      : one
        ? one.title || t(one.kind === 'gone' ? 'library.scope.gone' : 'library.untitled')
        : '',
    clear: () => p.onChange([]),
    items: [{ id: '', name: t('library.scope.whole') }],
    chosen: one ? undefined : '',
    onPick: () => p.onChange([]),
    body: (
      <div className="border-t border-rule pt-2">
        <ScopePicker scope={p.scope} onChange={p.onChange} />
      </div>
    ),
  }
}

/** The chat's message box; its own options are the job and where the library is searched. */
export function Composer(props: {
  text: string
  setText: (text: string) => void
  draft: DraftFiles
  pending: boolean
  send: (content: string) => Promise<void>
  /** The open chat, and how a spoken message is sent to it (ADR 0093). */
  chat: string | undefined
  /** The agent or flow a new chat will be with. */
  who?: string | null
  say: (content: string, hearer: Hearer) => Promise<Reply>
  onStop: () => void
  focus: Focus
  choice: ModelChoice
  scope?: Scope
}) {
  const t = useT()
  const { focus, send, scope, chat, who, say, ...box } = props
  const v = useVoiceText()
  const talk = useTalk({
    id: chat,
    about: `${who ?? ''} ${focus.jobId ?? ''}`,
    busy: props.pending,
    say,
    stop: props.onStop,
    says: { table: v('voice.table'), math: v('voice.math'), formula: v('voice.formula') },
  })
  const enabled = useMe().data?.voice_enabled && !!navigator.mediaDevices?.getUserMedia
  const job = useJobOption(focus)
  const where = useScopeOption(scope)
  if (talk.step !== 'off') return <TalkBar view={talk} />
  return (
    <>
      <TalkNote view={talk} />
      <MessageField
        {...box}
        talk={enabled && <TalkButton />}
        label={t('coach.message_aria')}
        placeholder={t('coach.placeholder')}
        maxLength={MAX_MESSAGE}
        onSend={() => void send(props.text)}
        options={[where, job].filter((o) => !!o)}
      />
      <ErrorMessage error={scope?.error} />
    </>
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
