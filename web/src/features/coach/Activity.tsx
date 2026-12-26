import type { ReactNode } from 'react'
import { ChevronRight, CircleAlert, Loader2, ShieldCheck } from 'lucide-react'
import { useI18n } from '@/i18n'
import { SearchSuggestions } from '@/components/SearchSuggestions'
import { cn } from 'cn'
import type { Citation } from './api'
import {
  contextLines,
  noticeText,
  stepLabel,
  type Context,
  type Step,
  type Usage,
} from './activity'

/** The model's own summary of its reasoning, as Claude shows it: live while it thinks. */
function Thinking({ text, running }: { text: string; running: boolean }) {
  const { t } = useI18n()
  if (!text) return null
  return (
    <div>
      <p className="text-xs font-medium text-muted-foreground">
        {running ? t('coach.activity.thinking_now') : t('coach.activity.thinking')}
      </p>
      <p className="whitespace-pre-wrap break-words text-muted-foreground italic">{text}</p>
    </div>
  )
}

/** What the provider counted for the reply: the output includes the thinking (it is billed). */
function Tokens({ usage }: { usage: Usage }) {
  const { t, locale } = useI18n()
  const n = (v: number) => v.toLocaleString(locale)
  return (
    <p className="text-xs text-muted-foreground">
      {t('coach.activity.tokens', {
        input: n(usage.input),
        output: n(usage.output),
        thinking: n(usage.thinking),
      })}
    </p>
  )
}

/** The steps it took, one line each. */
function StepList({ steps }: { steps: Step[] }) {
  const { t } = useI18n()
  if (steps.length === 0) return null
  return (
    <ol className="space-y-1">
      {steps.map((s) => (
        <li key={s.id} className="flex items-center gap-2">
          {s.status === 'running' ? (
            <Loader2 className="size-3.5 animate-spin" aria-hidden />
          ) : s.status === 'error' ? (
            <CircleAlert className="size-3.5 text-destructive" aria-hidden />
          ) : (
            <span className="size-3.5 text-center text-xs text-primary" aria-hidden>
              ✓
            </span>
          )}
          <span>
            {stepLabel(s, t)}
            {s.why && <span className="text-muted-foreground">: {s.why}</span>}
          </span>
          {s.status === 'error' && (
            <span className="text-destructive">{t('coach.activity.failed')}</span>
          )}
        </li>
      ))}
    </ol>
  )
}

/** What the coach did for this reply, collapsed like a "worked for…" row: the steps it took,
 *  the web queries and sources, and exactly what was in its context. */
export function Activity({
  steps,
  context,
  queries = [],
  citations = [],
  notices = [],
  thought = '',
  usage,
  running = false,
}: {
  steps: Step[]
  context?: Context | null
  queries?: string[]
  citations?: Citation[]
  notices?: string[]
  thought?: string
  usage?: Usage | null
  running?: boolean
}) {
  const { t, locale } = useI18n()
  const lines = context ? contextLines(context, t, locale) : []
  if (!running && !thought && steps.length === 0 && lines.length === 0 && notices.length === 0)
    return null
  const summary = running
    ? steps.length
      ? t('coach.activity.working_steps', { count: steps.length })
      : t('coach.activity.working')
    : [
        steps.length
          ? t('coach.activity.steps', { count: steps.length })
          : t('coach.activity.context_used'),
        citations.length ? t('coach.activity.sources', { count: citations.length }) : '',
      ]
        .filter(Boolean)
        .join(' · ')
  return (
    <div className="space-y-1">
      <details open={running} className="group text-sm" aria-label={t('coach.activity.aria')}>
        <summary
          className={cn(
            't-ui flex w-fit cursor-pointer items-center gap-1.5 py-1 text-soft outline-none select-none hover:text-ink focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden',
          )}
        >
          {running ? (
            <Loader2 className="size-3.5 animate-spin" aria-hidden />
          ) : (
            <ChevronRight
              className="size-3.5 transition-transform group-open:rotate-90"
              aria-hidden
            />
          )}
          <span role={running ? 'status' : undefined}>{summary}</span>
        </summary>
        <div className="t-ui mt-1 space-y-2 border-l border-rule pl-3">
          <Thinking text={thought} running={running} />
          <StepList steps={steps} />
          {queries.length > 0 && (
            <p className="text-muted-foreground">
              {t('coach.activity.searched', { queries: queries.join(' · ') })}
            </p>
          )}
          {usage && <Tokens usage={usage} />}
          {lines.length > 0 && (
            <div>
              <p className="text-xs font-medium text-muted-foreground">
                {t('coach.activity.in_context')}
              </p>
              <ul className="list-disc pl-5 text-muted-foreground">
                {lines.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </details>
      {notices.map((code) =>
        code === 'sensitive_hidden' ? (
          <Guardrail key={code}>
            <p className="text-sm">{noticeText(code, t)}</p>
          </Guardrail>
        ) : (
          // a blocked reply says so itself, in its own box (Transcript)
          code !== 'blocked' && (
            <p key={code} role="note" className="text-xs text-amber-600 dark:text-amber-400">
              {noticeText(code, t)}
            </p>
          )
        ),
      )}
    </div>
  )
}

/** What the guardrail did, set apart from what the Assistant says (ADR 0092). */
export function Guardrail({ children }: { children: ReactNode }) {
  const { t } = useI18n()
  return (
    <div role="note" className="space-y-1 rounded-lg border border-amber-600/40 bg-amber-500/5 p-3">
      <p className="flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400">
        <ShieldCheck className="size-4 shrink-0" aria-hidden />
        {t('coach.guardrail')}
      </p>
      {children}
    </div>
  )
}

/** Web sources, and Google's Search Suggestion chip. */
export function Sources({
  citations,
  suggestionsHtml,
  onOpen,
}: {
  citations: Citation[]
  suggestionsHtml?: string | null
  onOpen?: (i: number) => void
}) {
  const { t } = useI18n()
  if (citations.length === 0 && !suggestionsHtml) return null
  return (
    <div className="mt-2 space-y-2 text-xs">
      {citations.length > 0 && (
        <div>
          <p className="font-medium text-muted-foreground">{t('coach.activity.sources_title')}</p>
          <ul className="space-y-0.5">
            {citations
              .map((c, i) => [c, i] as const)
              .filter(([c]) => /^https?:\/\//i.test(c.uri))
              .map(([c, i]) => (
                <li key={c.uri}>
                  {onOpen ? (
                    <button
                      type="button"
                      onClick={() => onOpen(i)}
                      className="text-left underline underline-offset-2 hover:text-vermilion focus-visible:outline-2 focus-visible:outline-vermilion"
                    >
                      {i + 1}. {c.title}
                    </button>
                  ) : (
                    <a
                      href={c.uri}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline underline-offset-2"
                    >
                      {c.title}
                    </a>
                  )}
                </li>
              ))}
          </ul>
        </div>
      )}
      {suggestionsHtml && (
        <SearchSuggestions html={suggestionsHtml} title={t('coach.activity.suggestions_title')} />
      )}
    </div>
  )
}
