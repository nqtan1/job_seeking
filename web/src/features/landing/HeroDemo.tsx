import { buttonVariants } from '@/components/ui/button'
import { StepEvents } from '@/features/helpers/StepEvents'
import { useT } from '@/i18n'
import { RECORDED_EVENTS, RECORDED_RISK, RECORDED_SIGNS, useLoop } from './lib'

const SHOWN = RECORDED_SIGNS.slice(0, 2)
const STEPS = RECORDED_EVENTS.length

/** The hero's "live" card: the recorded run replayed step by step, in a loop (ADR 0047). */
export function HeroDemo({ tryable }: { tryable: boolean }) {
  const t = useT()
  const k = useLoop(STEPS) // k steps done; k === STEPS: the result
  const events = RECORDED_EVENTS.slice(0, k)
  if (k < STEPS) events.push({ ...RECORDED_EVENTS[k], status: 'running', ms: null })
  return (
    <aside
      aria-labelledby="hero-demo"
      className="space-y-3 border-y-2 border-ink bg-sheet p-5 text-ink"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 id="hero-demo" className="t-caps text-soft">
          {t('landing.hero.example')}
        </h2>
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <span
            aria-hidden
            className="size-2 rounded-full bg-vermilion motion-safe:animate-pulse"
          />
          {t('landing.hero.checker')}
        </span>
      </div>
      {/* the replay is decoration: screen readers get the finished run once, not every tick */}
      <div aria-hidden={k < STEPS} className="min-h-16">
        <StepEvents events={events} live={k < STEPS} />
      </div>
      {/* always laid out, so the card keeps its height while the run plays */}
      <div
        aria-hidden={k < STEPS}
        className={`space-y-2 border-t border-rule pt-3 text-sm transition-opacity duration-500 motion-reduce:transition-none ${k < STEPS ? 'opacity-0' : ''}`}
      >
        <p>
          <span className="font-medium">{t('landing.try.risk')}: </span>
          <span className="rounded-(--control-radius) border border-vermilion px-2 py-0.5 text-xs font-medium text-vermilion">
            {t(`landing.try.risk.${RECORDED_RISK}`)}
          </span>
        </p>
        <ul className="list-disc space-y-1 ps-5">
          {SHOWN.map((s) => (
            <li key={s}>{t(s)}</li>
          ))}
        </ul>
      </div>
      {tryable && (
        <a href="#try" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
          {t('landing.hero.yourself')}
        </a>
      )}
    </aside>
  )
}
