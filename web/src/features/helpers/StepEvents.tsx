import { useState } from 'react'
import { Check, Loader2, X } from 'lucide-react'
import { type Key, catalogs, useT } from '@/i18n'
import { cn } from 'cn'
import type { components } from '@/lib/api/schema'
import { toolText } from '@/features/tools/api'
import { SearchSuggestions } from '@/components/SearchSuggestions'

type StepEvent = components['schemas']['StepEvent']

/** One row per step: a "running" event opens it, its "done"/"error" closes it (ADR 0045); a
 *  tool row keeps what it was asked, then what it answered, on the next line. */
function rows(events: StepEvent[]): StepEvent[] {
  const out: StepEvent[] = []
  for (const e of events) {
    const open = out.findLastIndex(
      (r) => r.status === 'running' && r.kind === e.kind && r.tool === e.tool,
    )
    if (e.status !== 'running' && open >= 0) {
      const asked = out[open].detail
      out[open] = { ...e, detail: [asked, e.detail && `→ ${e.detail}`].filter(Boolean).join('\n') }
    } else out.push(e)
  }
  return out
}

const ICON = {
  running: <Loader2 aria-hidden className="size-3.5 motion-safe:animate-spin" />,
  done: <Check aria-hidden className="size-3.5 text-success" />,
  error: <X aria-hidden className="size-3.5 text-destructive" />,
}

/** A tool call's inputs or answer start: untrusted plain text (React escapes it), two lines
 *  until opened. ponytail: "long" by length, not measured overflow. */
function Detail({ text }: { text: string }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const long = text.length > 120
  return (
    <div className="ms-5.5 text-muted-foreground">
      <p className={cn('break-words whitespace-pre-wrap', long && !open && 'line-clamp-2')}>
        {text}
      </p>
      {long && (
        <button
          type="button"
          aria-expanded={open}
          className="text-primary underline-offset-2 hover:underline"
          onClick={() => setOpen(!open)}
        >
          {t(open ? 'helpers.events.less' : 'helpers.events.more')}
        </button>
      )}
    </div>
  )
}

/** What happened inside one agent run: plan → tool calls → answer, as a small timeline.
 *  Shared by Try it, the free try and the live view; ``live`` marks the step running now. */
export function StepEvents({ events, live = false }: { events: StepEvent[]; live?: boolean }) {
  const t = useT()
  const list = rows(events)
  if (!list.length) return null
  const now = live ? list.findLastIndex((r) => r.status === 'running') : -1
  const label = (e: StepEvent) =>
    e.kind === 'tool'
      ? toolText(t, e.tool ?? '', 'name')
      : t(e.kind === 'plan' ? 'helpers.events.plan' : 'helpers.events.answer')
  const reason = (code: string | null | undefined) => {
    const key = `helpers.rerr.${code}`
    return key in catalogs.en ? ` · ${t(key as Key)}` : ''
  }
  return (
    <ol aria-label={t('helpers.events.title')} className="space-y-1 text-xs">
      {list.map((e, i) => (
        <li key={i}>
          <div
            className={cn(
              'flex items-center gap-2 transition-colors duration-300 motion-reduce:transition-none',
              e.status === 'running' && 'text-muted-foreground',
            )}
          >
            {ICON[e.status]}
            <span>
              {label(e)}
              {e.status === 'running' && ` · ${t('helpers.events.running')}`}
              {e.status === 'error' && ` · ${t('helpers.used_failed')}${reason(e.code)}`}
            </span>
            {e.ms != null && (
              <span className="text-muted-foreground tabular-nums">
                {(e.ms / 1000).toFixed(1)} s
              </span>
            )}
            {i === now && (
              <span className="ms-auto flex items-center gap-1 text-primary">
                <span
                  aria-hidden
                  className="size-2 rounded-full bg-primary motion-safe:animate-pulse"
                />
                {t('helpers.events.now')}
              </span>
            )}
          </div>
          {e.detail && <Detail text={e.detail} />}
          {e.search_suggestions_html && (
            <div className="ms-5.5 mt-1">
              <SearchSuggestions
                html={e.search_suggestions_html}
                title={t('helpers.events.suggestions')}
              />
            </div>
          )}
        </li>
      ))}
    </ol>
  )
}
