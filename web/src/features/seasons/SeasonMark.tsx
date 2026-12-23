import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Modal } from '@/components/Modal'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import { cn } from 'cn'
import { firstToday, regionsOf, sceneOn, useSeasons, yearFrom, type Scene } from './calendar'
import { useSeasonText } from './messages'
import { SeasonChoice } from './SeasonChoice'
import { shower } from './shower'
import { Vignette } from './Vignette'

const FOCUS =
  'rounded-(--control-radius) outline-offset-2 focus-visible:outline-2 focus-visible:outline-vermilion'
const calm = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

/** Today, read again when the tab comes back: an app left open overnight changes its scene. */
function useDate() {
  const [date, set] = useState(() => new Date())
  useEffect(() => {
    const look = () => {
      if (document.hidden) return
      set((d) => (d.toDateString() === new Date().toDateString() ? d : new Date()))
    }
    document.addEventListener('visibilitychange', look)
    return () => document.removeEventListener('visibilitychange', look)
  }, [])
  return date
}

/** The season on the masthead: a small scene standing on its rule, which opens the year ahead and
 *  the choice. The shower opens the day once; a key or a tap ends it. */
export default function SeasonMark() {
  const w = useSeasonText()
  const { lang } = useI18n()
  const [choice] = useSeasons()
  const date = useDate()
  const today = sceneOn(date, regionsOf(choice, lang))
  const [open, setOpen] = useState(false)
  const [playing, setPlaying] = useState<Scene | null>(null)
  const button = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (calm() || document.hidden) return
    // on the next tick: StrictMode mounts twice, and the first page paints before the shower
    const id = setTimeout(() => firstToday(today, date) && setPlaying(today), 700)
    return () => clearTimeout(id)
  }, [today, date])

  const ended = useCallback(() => setPlaying(null), [])
  const shown = playing ?? today
  const close = () => {
    setOpen(false)
    button.current?.focus()
  }
  return (
    <>
      {/* only the room the places and the controls leave: from the whole scene to a glimpse, then
          nothing (the choice is in Settings too). The negative margin gives the row's gap back. */}
      <div className="@container -mt-2 -mr-4 -mb-0.5 min-w-0 max-w-44 flex-[100_1_0] self-end md:max-w-64">
        <button
          ref={button}
          type="button"
          aria-haspopup="dialog"
          aria-label={w('open', w(shown))}
          title={w(shown)}
          onClick={() => {
            firstToday(today, date) // seen: today's shower will not start over the panel
            setPlaying(null)
            setOpen(true)
          }}
          className={cn('hidden h-10 w-[calc(100%-1rem)] cursor-pointer @min-[4rem]:block', FOCUS)}
        >
          <Vignette key={shown} scene={shown} className="h-full w-full" />
        </button>
      </div>
      {playing && <Shower key={playing} scene={playing} onDone={ended} />}
      <Modal open={open} label={w('title')} onClose={close} side>
        <SeasonPanel
          date={date}
          today={today}
          onClose={close}
          onPlay={(scene) => {
            close()
            setPlaying(scene)
          }}
        />
      </Modal>
    </>
  )
}

function Shower({ scene, onDone }: { scene: Scene; onDone: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    if (!ref.current) return
    const { fade, stop } = shower(ref.current, scene, onDone)
    window.addEventListener('keydown', fade)
    window.addEventListener('pointerdown', fade)
    return () => {
      window.removeEventListener('keydown', fade)
      window.removeEventListener('pointerdown', fade)
      stop()
    }
  }, [scene, onDone])
  return createPortal(
    <canvas
      ref={ref}
      aria-hidden="true"
      data-testid="season-shower"
      className="pointer-events-none fixed inset-0 z-30 h-full w-full"
    />,
    document.body,
  )
}

function SeasonPanel(props: {
  date: Date
  today: Scene
  onClose: () => void
  onPlay: (s: Scene) => void
}) {
  const w = useSeasonText()
  const { lang, locale } = useI18n()
  const [choice] = useSeasons()
  const still = calm()
  const days = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' })
  const spans = yearFrom(props.date, regionsOf(choice, lang))
  return (
    <div className="min-h-full space-y-5 bg-paper px-(--gutter) pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))] font-serif text-ink">
      <div className="flex items-center justify-between border-b border-ink pb-2">
        <h2 className="t-caps text-soft">{w('title')}</h2>
        <button type="button" onClick={props.onClose} className={cn('t-ui min-h-11 px-2', FOCUS)}>
          {w('close')}
        </button>
      </div>
      <div>
        <Vignette scene={props.today} className="w-full border-b border-ink" />
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <p className="t-display-m">{w(props.today)}</p>
          {!still && choice !== 'off' && (
            <Button variant="outline" className="h-11" onClick={() => props.onPlay(props.today)}>
              {w('play')}
            </Button>
          )}
        </div>
        <p className="t-note mt-1">{w(still ? 'still' : 'lead')}</p>
      </div>
      <SeasonChoice />
      {choice !== 'off' && (
        <section aria-labelledby="season-year">
          <h3 id="season-year" className="t-caps text-soft">
            {w('coming')}
          </h3>
          <ol className="mt-2 divide-y divide-rule border-y border-rule">
            {spans.map((s, i) => (
              <li key={s.from.getTime()}>
                <button
                  type="button"
                  disabled={still}
                  aria-label={still ? undefined : w('preview', w(s.scene))}
                  onClick={() => props.onPlay(s.scene)}
                  className={cn(
                    'grid w-full grid-cols-[6rem_minmax(0,1fr)] items-end gap-x-4 pt-2 text-left enabled:cursor-pointer enabled:hover:bg-sheet',
                    FOCUS,
                  )}
                >
                  <Vignette scene={s.scene} className="h-10 w-24" />
                  <span className="pb-1.5">
                    <span className="t-body block">{w(s.scene)}</span>
                    <span className="t-ui block text-soft tabular-nums">
                      {i === 0
                        ? `${w('now')} – ${days.format(s.to)}`
                        : days.formatRange(s.from, s.to)}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  )
}
