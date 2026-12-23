import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useEditSummary } from './api'
import { LINK } from './Facts'
import { appLink, SUMMARY_MAX, type Fact, type Line, type Page } from './lib'
import { useDiaryText } from './messages'

type Facts = Map<string, Fact>

/** The written page: summary (or the person's edit of it), highlights, still open, ideas. Model
 *  text is plain text; only the facts it cites are links. */
export function Story({ page }: { page: Page }) {
  const t = useDiaryText()
  const facts: Facts = new Map(page.facts.map((f) => [f.ref, f]))
  const story = page.story
  return (
    <>
      <Summary page={page} facts={facts} />
      {story && (
        <Lines
          id="highlights"
          title={t('diary.highlights')}
          lines={story.highlights}
          facts={facts}
        />
      )}

      {story && <Lines id="open" title={t('diary.open')} lines={story.open} facts={facts} />}
      {!!story?.ideas.length && (
        <section aria-labelledby="diary-ideas" className="space-y-1">
          <h3 id="diary-ideas" className="t-caps">
            {t('diary.ideas')}
          </h3>
          <ul className="list-disc space-y-1 pl-5">
            {story.ideas.map((idea) => (
              <li key={idea} className="break-words">
                {idea}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  )
}

function Lines(p: { id: string; title: string; lines: Line[]; facts: Facts }) {
  if (p.lines.length === 0) return null
  return (
    <section aria-labelledby={`diary-${p.id}`} className="space-y-1">
      <h3 id={`diary-${p.id}`} className="t-caps">
        {p.title}
      </h3>
      <ul className="list-disc space-y-2 pl-5">
        {p.lines.map((line) => (
          <li key={line.text}>
            <span className="break-words">{line.text}</span>
            <Sources refs={line.facts} facts={p.facts} />
          </li>
        ))}
      </ul>
    </section>
  )
}

/** What a line rests on, by the facts' titles. */
function Sources({ refs, facts }: { refs: string[]; facts: Facts }) {
  const t = useDiaryText()
  const found = refs.flatMap((ref) => facts.get(ref) ?? [])
  if (found.length === 0) return null
  return (
    <ul aria-label={t('diary.sources')} className="t-ui flex flex-wrap gap-x-3 text-soft">
      {found.map((f) => {
        const link = appLink(f.link)
        return (
          <li key={f.ref} className="min-w-0">
            {link ? (
              <Link to={link} className={LINK}>
                {f.title}
              </Link>
            ) : (
              <span className="break-words">{f.title}</span>
            )}
          </li>
        )
      })}
    </ul>
  )
}

function Summary({ page, facts }: { page: Page; facts: Facts }) {
  const t = useDiaryText()
  const edit = useEditSummary(page.id)
  const [draft, setDraft] = useState<string | null>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const closed = useRef(false)
  const written = page.story?.summary ?? []
  const edited = page.edited_summary
  const close = () => {
    closed.current = true
    setDraft(null)
  }
  useEffect(() => {
    if (draft !== null || !closed.current) return
    closed.current = false
    opener.current?.focus()
  }, [draft])
  return (
    <section aria-labelledby="diary-summary" className="space-y-2">
      <h3 id="diary-summary" className="t-caps">
        {t('diary.summary')}
      </h3>
      {draft !== null ? (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault()
            edit.mutate(draft, { onSuccess: close })
          }}
        >
          <Textarea
            autoFocus
            aria-labelledby="diary-summary"
            maxLength={SUMMARY_MAX}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={edit.isPending}>
              {t('diary.save')}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={close}>
              {t('diary.cancel')}
            </Button>
          </div>
        </form>
      ) : (
        <>
          {edited != null ? (
            <p className="break-words whitespace-pre-line">{edited}</p>
          ) : (
            written.map((line) => (
              <div key={line.text}>
                <p className="break-words">{line.text}</p>
                <Sources refs={line.facts} facts={facts} />
              </div>
            ))
          )}
          <div className="flex flex-wrap items-center gap-2">
            {edited != null && <span className="t-ui text-soft">{t('diary.edited')}</span>}
            <Button
              ref={opener}
              size="sm"
              variant="outline"
              onClick={() => setDraft(edited ?? written.map((l) => l.text).join('\n'))}
            >
              {t('diary.edit')}
            </Button>
            {edited != null && (
              <Button
                size="sm"
                variant="ghost"
                disabled={edit.isPending}
                onClick={() => edit.mutate(null)}
              >
                {t('diary.original')}
              </Button>
            )}
          </div>
        </>
      )}
      <ErrorMessage error={edit.error} />
    </section>
  )
}
