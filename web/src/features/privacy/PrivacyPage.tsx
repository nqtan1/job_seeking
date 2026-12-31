import { Link } from 'react-router'
import { useT, type Key } from '@/i18n'
import { Details, LegalFrame } from './LegalPage'
import { legalInfo } from './legal'

const ROWS: [Key, Key][] = [
  ['privacy.r1', 'privacy.d1'],
  ['privacy.r2', 'privacy.d2'],
  ['privacy.r3', 'privacy.d3'],
  ['privacy.r4', 'privacy.d4'],
  ['privacy.r5', 'privacy.d5'],
  ['privacy.r6', 'privacy.d6'],
  ['privacy.r7', 'privacy.d7'],
  ['privacy.r8', 'privacy.d8'],
  ['privacy.r9', 'privacy.d9'],
  ['privacy.r10', 'privacy.d10'],
  ['privacy.r11', 'privacy.d11'],
  ['privacy.r12', 'privacy.d12'],
  ['privacy.r13', 'privacy.d13'],
]

export function PrivacyPage() {
  const t = useT()
  const info = legalInfo()
  return (
    <LegalFrame title="privacy.title">
      <p className="text-sm text-muted-foreground">{t('privacy.intro')}</p>

      <section className="space-y-2">
        <h2 className="font-display text-2xl">{t('privacy.h_who')}</h2>
        <p>{t('privacy.who')}</p>
        <Details
          rows={[
            ['legal.name', info.publisher],
            ['legal.contact', info.contact],
          ]}
        />
      </section>

      <section className="space-y-2">
        <h2 className="font-display text-2xl">{t('privacy.h_process')}</h2>
        <p>{t('privacy.process')}</p>
      </section>

      <section className="space-y-2">
        <h2 className="font-display text-2xl">{t('privacy.h_where')}</h2>
        <p>
          {info.host ? t('privacy.where_a_named', { host: info.host }) : t('privacy.where_a')}{' '}
          {info.ai ? t('privacy.where_ai_named', { ai: info.ai }) : t('privacy.where_ai')}{' '}
          <strong>{t('privacy.where_b')}</strong>
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="font-display text-2xl">{t('privacy.h_keep')}</h2>
        <ul className="divide-y rounded-lg border">
          {ROWS.map(([what, howLong]) => (
            <li key={what} className="grid gap-1 p-3 sm:grid-cols-2">
              <span>{t(what)}</span>
              <span className="text-muted-foreground">{t(howLong)}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="font-display text-2xl">{t('privacy.h_services')}</h2>
        <p>{t('privacy.sentry')}</p>
        <p>{t('privacy.posthog')}</p>
        <p>{t('privacy.brevo')}</p>
        <p>{t('privacy.shops')}</p>
        <p>{info.ai ? t('privacy.voice_named', { ai: info.ai }) : t('privacy.voice')}</p>
      </section>

      <section className="space-y-2">
        <h2 className="font-display text-2xl">{t('privacy.h_rights')}</h2>
        <p>{t('privacy.rights')}</p>
      </section>

      <Link to="/signin" className="text-sm text-primary underline">
        {t('privacy.back')}
      </Link>
    </LegalFrame>
  )
}
