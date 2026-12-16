import { Link } from 'react-router'
import { Kicker } from '@/components/type/Kicker'
import { Rule } from '@/components/type/Rule'
import { SignInMethods } from '@/features/auth/SignInMethods'
import { TwoStepCard } from '@/features/auth/TwoStep'
import { ConsentSettings } from '@/features/radar/Consent'
import { SignatureCard } from '@/features/signature/SignatureCard'
import { useT } from '@/i18n'
import { useSearchState } from '@/lib/useSearchState'
import { cn } from 'cn'
import { AnalyticsCard } from './Analytics'
import { useMe } from './api'
import {
  AccountCard,
  AiActivityCard,
  DeleteCard,
  ExportCard,
  RemindersCard,
  SessionsCard,
} from './Cards'
import { LanguageChoice, ThemeChoice } from './Choices'
import { MemoryCard } from './Memory'
import { useSettingsText } from './messages'

const SECTIONS = ['you', 'memory', 'notices', 'look', 'privacy', 'security'] as const
type Section = (typeof SECTIONS)[number]
const FOCUS =
  'rounded-(--control-radius) outline-offset-2 focus-visible:outline-2 focus-visible:outline-vermilion'
const LINK = cn('text-vermilion underline underline-offset-2', FOCUS)
/** The cards keep their logic and markup; on this page their surface names map to Daybook tokens. */
const SKIN =
  'space-y-6 [--accent-foreground:var(--ink)] [--accent:var(--paper)] [--border:var(--rule)] [--card-foreground:var(--ink)] [--card:var(--sheet)] [--input:var(--rule)] [--muted-foreground:var(--soft)] [--muted:var(--paper)] [--panel-shadow:none] [--primary-foreground:var(--paper)] [--primary:var(--ink)] [--radius:var(--control-radius)] [--ring:var(--vermilion)]'

/** `/settings` with Daybook: one section at a time (`?sec=` in the URL), the same cards as before. */
export function DaybookSettings() {
  const t = useSettingsText()
  const tt = useT()
  const [s, set] = useSearchState(['sec'] as const)
  const here: Section = (SECTIONS as readonly string[]).includes(s.sec) ? (s.sec as Section) : 'you'
  return (
    <div className="space-y-6">
      <header>
        <Kicker>{tt('settings.title')}</Kicker>
        <h1 className="t-display-m">{tt('settings.title')}</h1>
        <p className="t-note">{t('set.lead')}</p>
      </header>
      <Rule kind="double" />
      <div className="grid gap-8 lg:grid-cols-[12rem_minmax(0,1fr)_14rem]">
        <nav aria-label={t('set.sections')}>
          <ul className="flex flex-wrap gap-x-5 lg:block">
            {SECTIONS.map((x) => (
              <li key={x}>
                <button
                  type="button"
                  aria-pressed={x === here}
                  onClick={() => set({ sec: x === 'you' ? '' : x })}
                  className={cn(
                    't-body min-h-11 text-left',
                    FOCUS,
                    x === here ? 'font-semibold text-ink' : 'text-soft hover:text-ink',
                  )}
                >
                  {t(`set.sec.${x}`)}
                </button>
              </li>
            ))}
          </ul>
        </nav>
        <section aria-labelledby="set-title" className="min-w-0 space-y-4">
          <h2 id="set-title" className="t-display-m">
            {t(`set.sec.${here}`)}
          </h2>
          <Rule kind="ink" />
          <div className={SKIN}>
            <Body section={here} />
          </div>
        </section>
        <aside className="t-note">
          {t('set.accounts')}{' '}
          <Link to="/tools" className={LINK}>
            {t('set.accounts_link')}
          </Link>
          .
        </aside>
      </div>
    </div>
  )
}

function Body({ section }: { section: Section }) {
  const t = useSettingsText()
  const me = useMe().data
  switch (section) {
    case 'you':
      return (
        <>
          <AccountCard />
          <p className="t-body">
            {t('set.profile')}{' '}
            <Link to="/profile" className={LINK}>
              {t('set.profile_link')}
            </Link>
          </p>
          <LanguageChoice />
          <SignatureCard name={me?.user.display_name} />
        </>
      )
    case 'memory':
      return <MemoryCard />
    case 'notices':
      return (
        <>
          <RemindersCard />
          {me?.helpers_enabled && (
            <p className="t-body">
              {t('set.telegram')}{' '}
              <Link to="/tools?connect=telegram" className={LINK}>
                {t('set.telegram_link')}
              </Link>
            </p>
          )}
        </>
      )
    case 'look':
      return (
        <>
          <ThemeChoice />
          <LanguageChoice />
        </>
      )
    case 'privacy':
      return (
        <>
          <ExportCard />
          <ConsentSettings />
          <AnalyticsCard />
          <AiActivityCard />
          <DeleteCard />
        </>
      )
    case 'security':
      return (
        <>
          <SignInMethods />
          {me?.totp_enabled && <TwoStepCard maxAgeSeconds={me.session.stepup_max_age_seconds} />}
          <SessionsCard />
        </>
      )
  }
}
