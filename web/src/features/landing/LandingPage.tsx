import { useEffect } from 'react'
import { Link } from 'react-router'
import {
  FolderCheck,
  PenLine,
  Search,
  ShieldAlert,
  ShieldCheck,
  Target,
  Workflow,
  type LucideIcon,
} from 'lucide-react'
import { buttonVariants } from '@/components/ui/button'
import { Kicker } from '@/components/type/Kicker'
import { Rule } from '@/components/type/Rule'
import { PublicFrame } from '@/features/auth/PublicFrame'
import { PUBLIC_FRAME } from '@/features/auth/lib'
import { track } from '@/lib/analytics'
import { registerMessages, useT } from '@/i18n'
import { landing } from '@/i18n/messages/landing'
import { LegalLinks } from '@/features/privacy/LegalPage'
import { HeroDemo } from './HeroDemo'
import { useDemoStatus } from './lib'
import { TryDemo } from './TryDemo'

registerMessages(landing) // with this lazy chunk, before the page renders

const STEPS = [1, 2, 3] as const
const GETS = ['ask', 'automate', 'decide', 'results'] as const
const PACK = ['scams', 'fit', 'letters'] as const // the job-search pack
type Card = (typeof GETS)[number] | (typeof PACK)[number]
const ICONS: Record<Card, LucideIcon> = {
  ask: Search,
  automate: Workflow,
  decide: ShieldCheck,
  scams: ShieldAlert,
  fit: Target,
  letters: PenLine,
  results: FolderCheck,
}
const SECTION = `${PUBLIC_FRAME} py-8 md:py-12`
const H2 = 't-display-m'
const CARD = 'border-t-2 border-ink pt-3'
// a short fade-up, skipped for people who ask for less motion
const RISE =
  'motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 duration-500'

/** The public page at `/` for signed-out visitors (ADR 0044). */
export function LandingPage() {
  const t = useT()
  useEffect(() => track('landing_viewed'), [])
  const { tryable, results } = useDemoStatus()
  return (
    <PublicFrame
      action={
        <Link to="/signin" className={buttonVariants({ variant: 'outline' })}>
          {t('landing.sign_in')}
        </Link>
      }
    >
      <main className="flex-1">
        <Hero tryable={tryable} />
        {tryable && <Try />}
        <How />
        <Gets results={results} />
      </main>
      <footer className={`${PUBLIC_FRAME} pb-6`}>
        <Rule kind="hairline" />
        <div className="flex flex-wrap items-center gap-2 py-4 text-sm text-soft">
          <ShieldCheck aria-hidden className="size-4 shrink-0" />
          {t('landing.privacy')}
          <LegalLinks className="text-vermilion" />
        </div>
      </footer>
    </PublicFrame>
  )
}

function Hero({ tryable }: { tryable: boolean }) {
  const t = useT()
  return (
    <section
      aria-labelledby="landing-title"
      className={`${SECTION} ${RISE} grid items-center gap-8 md:py-14 lg:grid-cols-[3fr_2fr] lg:gap-16`}
    >
      <div className="space-y-6">
        <Kicker>{t('landing.badge')}</Kicker>
        <h1 id="landing-title" className="t-display-l max-w-3xl text-balance sm:text-[52px]">
          {t('landing.title')}
        </h1>
        <p className="t-lead max-w-2xl text-soft">{t('landing.lead')}</p>
        <div className="flex flex-wrap gap-3">
          {tryable && (
            <a href="#try" className={buttonVariants({ size: 'lg' })}>
              {t('landing.try')}
            </a>
          )}
          <Link
            to="/signin?mode=signup"
            className={buttonVariants({ size: 'lg', variant: tryable ? 'outline' : 'default' })}
          >
            {t('landing.sign_up')}
          </Link>
        </div>
      </div>
      <HeroDemo tryable={tryable} />
    </section>
  )
}

function How() {
  const t = useT()
  return (
    <section aria-labelledby="landing-how" className={`${SECTION} space-y-6`}>
      <h2 id="landing-how" className={H2}>
        {t('landing.how.title')}
      </h2>
      <Rule kind="double" />
      <ol className="grid gap-6 md:grid-cols-3">
        {STEPS.map((n) => (
          <li key={n} className={CARD}>
            <span aria-hidden className="t-caps mb-2 block text-vermilion">
              {n}
            </span>
            <h3 className="t-body font-semibold">{t(`landing.how.${n}.title`)}</h3>
            <p className="t-note mt-1 not-italic">{t(`landing.how.${n}.text`)}</p>
          </li>
        ))}
      </ol>
    </section>
  )
}

function Gets({ results }: { results: boolean }) {
  const t = useT()
  return (
    <>
      <section aria-labelledby="landing-get" className={`${SECTION} space-y-6`}>
        <h2 id="landing-get" className={H2}>
          {t('landing.get.title')}
        </h2>
        <Rule kind="double" />
        <Cards keys={GETS.filter((k) => results || k !== 'results')} columns="sm:grid-cols-2" />
      </section>
      <section aria-labelledby="landing-pack" className={`${SECTION} space-y-6`}>
        <h2 id="landing-pack" className={H2}>
          {t('landing.pack.title')}
        </h2>
        <Rule kind="double" />
        <Cards keys={PACK} columns="md:grid-cols-3" />
      </section>
    </>
  )
}

function Cards({ keys, columns }: { keys: readonly Card[]; columns: string }) {
  const t = useT()
  return (
    <ul className={`grid gap-6 ${columns}`}>
      {keys.map((k) => {
        const Icon = ICONS[k]
        return (
          <li key={k} className={CARD}>
            <Icon aria-hidden className="mb-2 size-5 text-vermilion" />
            <h3 className="t-body font-semibold">{t(`landing.get.${k}`)}</h3>
            <p className="t-note mt-1 not-italic">{t(`landing.get.${k}.text`)}</p>
          </li>
        )
      })}
    </ul>
  )
}

/** The free try (ADR 0047). */
function Try() {
  const t = useT()
  return (
    <section id="try" aria-labelledby="landing-try" className={`${SECTION} scroll-mt-4`}>
      <div className="space-y-3 border-y-2 border-ink bg-sheet p-5 sm:p-8">
        <h2 id="landing-try" className={H2}>
          {t('landing.try.title')}
        </h2>
        <TryDemo />
      </div>
    </section>
  )
}
