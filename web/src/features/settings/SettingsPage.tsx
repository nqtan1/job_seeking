import type { ReactNode } from 'react'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Page } from '@/components/Page'
import { Panel } from '@/components/Panel'
import { H_SECTION } from '@/lib/ui'
import { LanguageSelect } from '@/components/LanguageSelect'
import { useT } from '@/i18n'
import { SignInMethods } from '@/features/auth/SignInMethods'
import { TwoStepCard } from '@/features/auth/TwoStep'
import { ConsentSettings } from '@/features/radar/Consent'
import { AnalyticsCard } from './Analytics'
import {
  AccountCard,
  AiActivityCard,
  DeleteCard,
  ExportCard,
  RemindersCard,
  SessionsCard,
} from './Cards'
import { DaybookSettings } from './DaybookSettings'
import { MemoryCard } from './Memory'
import { useMe } from '@/lib/me'
import { useSetLanguage } from './api'

/** One group of settings: a heading, then its cards in two columns on wide screens. */
function Group({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="space-y-3">
      <h2 id={id} className={H_SECTION}>
        {title}
      </h2>
      <div className="grid items-start gap-4 text-sm md:grid-cols-2">{children}</div>
    </section>
  )
}

const WIDE = 'md:col-span-2'

export function SettingsPage() {
  const t = useT()
  const setLanguage = useSetLanguage()
  const me = useMe().data
  if (me?.daybook_ui) return <DaybookSettings />
  return (
    <Page title={t('settings.title')} description={t('settings.description')}>
      <div className="space-y-10">
        <Group id="set-account" title={t('settings.sec.account')}>
          <AccountCard />
          <Panel title={t('lang.label')} description={t('lang.hint')}>
            <LanguageSelect onChange={(l) => setLanguage.mutate(l)} />
            {setLanguage.isError && <ErrorMessage error={setLanguage.error} />}
          </Panel>
          <SignInMethods />
          {me?.totp_enabled && <TwoStepCard maxAgeSeconds={me.session.stepup_max_age_seconds} />}
          <SessionsCard />
        </Group>
        <Group id="set-assistant" title={t('settings.sec.assistant')}>
          <div className={WIDE}>
            <MemoryCard />
          </div>
          <RemindersCard />
          <AiActivityCard />
        </Group>
        <Group id="set-privacy" title={t('settings.sec.privacy')}>
          <div className={WIDE}>
            <ConsentSettings />
          </div>
          <AnalyticsCard />
          <ExportCard />
          <div className={WIDE}>
            <DeleteCard />
          </div>
        </Group>
      </div>
    </Page>
  )
}
