import { APP_NAME } from '@/lib/brand'
import { useEffect } from 'react'
import { Link } from 'react-router'
import {
  FolderCheck,
  PenLine,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Target,
  Workflow,
  type LucideIcon,
} from 'lucide-react'
import { buttonVariants } from '@/components/ui/button'
import { LanguageSelect } from '@/components/LanguageSelect'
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
const SECTION = 'mx-auto w-full max-w-5xl px-4 py-12 sm:px-6 sm:py-16'
const H2 = 'text-2xl font-semibold tracking-tight'
const CARD = 'rounded-xl border bg-card p-5 text-card-foreground'
// a short fade-up, skipped for people who ask for less motion
const RISE =
  'motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 duration-500'

/** The public page at `/` for signed-out visitors (ADR 0044). */
export function LandingPage() {
  const t = useT()
  useEffect(() => track('landing_viewed'), [])
  const { tryable, results } = useDemoStatus()
  return (
    <div className="min-h-dvh bg-background text-foreground">
      <header className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
        <p className="flex items-center gap-2 text-lg font-semibold">
          <Sparkles aria-hidden className="size-5 text-primary" /> {APP_NAME}
        </p>
        <div className="flex items-center gap-2">
          <LanguageSelect id="landing-language" />
          <Link to="/signin" className={buttonVariants({ variant: 'outline' })}>
            {t('landing.sign_in')}
          </Link>
        </div>
      </header>
      <main>
        <Hero tryable={tryable} />
        {tryable && <Try />}
        <How />
        <Gets results={results} />
      </main>
      <footer className="border-t">
        <div
          className={`${SECTION} flex flex-wrap items-center gap-2 py-6 text-sm text-muted-foreground sm:py-6`}
        >
          <ShieldCheck aria-hidden className="size-4 shrink-0" />
          {t('landing.privacy')}
          <LegalLinks className="text-primary" />
        </div>
      </footer>
    </div>
  )
}

function Hero({ tryable }: { tryable: boolean }) {
  const t = useT()
  return (
    <section
      aria-labelledby="landing-title"
      className={`${SECTION} ${RISE} grid items-center gap-8 sm:pt-20 lg:grid-cols-[3fr_2fr]`}
    >
      <div className="space-y-6">
        <p className="inline-block rounded-full border px-3 py-1 text-xs font-medium text-muted-foreground">
          {t('landing.badge')}
        </p>
        <h1
          id="landing-title"
          className="max-w-3xl text-4xl font-semibold tracking-tight text-balance sm:text-5xl"
        >
          {t('landing.title')}
        </h1>
        <p className="max-w-2xl text-lg text-muted-foreground">{t('landing.lead')}</p>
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
      <ol className="grid gap-4 md:grid-cols-3">
        {STEPS.map((n) => (
          <li key={n} className={CARD}>
            <span
              aria-hidden
              className="mb-3 flex size-8 items-center justify-center rounded-full bg-primary text-sm font-semibold text-primary-foreground"
            >
              {n}
            </span>
            <h3 className="font-medium">{t(`landing.how.${n}.title`)}</h3>
            <p className="mt-1 text-sm text-muted-foreground">{t(`landing.how.${n}.text`)}</p>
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
        <Cards keys={GETS.filter((k) => results || k !== 'results')} columns="sm:grid-cols-2" />
      </section>
      <section aria-labelledby="landing-pack" className={`${SECTION} space-y-6`}>
        <h2 id="landing-pack" className={H2}>
          {t('landing.pack.title')}
        </h2>
        <Cards keys={PACK} columns="md:grid-cols-3" />
      </section>
    </>
  )
}

function Cards({ keys, columns }: { keys: readonly Card[]; columns: string }) {
  const t = useT()
  return (
    <ul className={`grid gap-4 ${columns}`}>
      {keys.map((k) => {
        const Icon = ICONS[k]
        return (
          <li key={k} className={CARD}>
            <Icon aria-hidden className="mb-3 size-5 text-primary" />
            <h3 className="font-medium">{t(`landing.get.${k}`)}</h3>
            <p className="mt-1 text-sm text-muted-foreground">{t(`landing.get.${k}.text`)}</p>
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
      <div className="space-y-3 rounded-2xl border bg-muted/40 p-6 sm:p-8">
        <h2 id="landing-try" className={H2}>
          {t('landing.try.title')}
        </h2>
        <TryDemo />
      </div>
    </section>
  )
}
