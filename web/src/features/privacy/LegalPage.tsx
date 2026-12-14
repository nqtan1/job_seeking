import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { registerMessages, useT, type Key } from '@/i18n'
import { legal } from '@/i18n/messages/legal'
import { legalInfo } from './legal'

registerMessages(legal) // with whichever lazy chunk shows a legal link, before it renders

/** Terms · Legal notice · Privacy, on the public pages and sign-in. */
export function LegalLinks({ className = '' }: { className?: string }) {
  const t = useT()
  return (
    <nav aria-label={t('legal.nav')} className={`flex flex-wrap gap-x-3 gap-y-1 ${className}`}>
      <Link to="/terms" className="underline">
        {t('legal.link_terms')}
      </Link>
      <Link to="/legal" className="underline">
        {t('legal.link_notice')}
      </Link>
      <Link to="/privacy" className="underline">
        {t('legal.link_privacy')}
      </Link>
    </nav>
  )
}

/** One "Label: value" line per detail the build provides; empty ones are left out. */
export function Details({ rows }: { rows: [Key, string][] }) {
  const t = useT()
  return rows
    .filter(([, value]) => value)
    .map(([label, value]) => (
      <p key={label}>
        {t(label)}{' '}
        {label === 'legal.contact' ? (
          <a href={`mailto:${value}`} className="underline">
            {value}
          </a>
        ) : (
          value
        )}
      </p>
    ))
}

/** Shared frame of the public legal pages (same as the privacy policy). */
export function LegalFrame({ title, children }: { title: Key; children: ReactNode }) {
  const t = useT()
  return (
    <main className="mx-auto max-w-2xl space-y-6 px-4 py-10">
      <h1 className="text-2xl font-semibold">{t(title)}</h1>
      {children}
      <LegalLinks className="text-sm text-primary" />
    </main>
  )
}

export function LegalNoticePage() {
  const t = useT()
  const info = legalInfo()
  return (
    <LegalFrame title="legal.title">
      <p className="text-sm text-muted-foreground">{t('legal.intro')}</p>
      <section className="space-y-2">
        <h2 className="text-lg font-medium">{t('legal.h_publisher')}</h2>
        <p>{t('legal.publisher')}</p>
        <Details
          rows={[
            ['legal.name', info.publisher],
            ['legal.contact', info.contact],
            ['legal.address', info.address],
            ['legal.director', info.publisher],
          ]}
        />
      </section>
      <section className="space-y-2">
        <h2 className="text-lg font-medium">{t('legal.h_host')}</h2>
        <p>{t('legal.host')}</p>
      </section>
      <p className="text-sm text-muted-foreground">{t('legal.updated')}</p>
    </LegalFrame>
  )
}

const TERMS: [Key, Key][] = [
  ['terms.h_service', 'terms.service'],
  ['terms.h_account', 'terms.account'],
  ['terms.h_use', 'terms.use'],
  ['terms.h_ai', 'terms.ai'],
  ['terms.h_content', 'terms.content'],
  ['terms.h_limits', 'terms.limits'],
  ['terms.h_liability', 'terms.liability'],
  ['terms.h_close', 'terms.close'],
  ['terms.h_changes', 'terms.changes'],
  ['terms.h_law', 'terms.law'],
]

export function TermsPage() {
  const t = useT()
  return (
    <LegalFrame title="terms.title">
      <p className="text-sm text-muted-foreground">{t('legal.updated')}</p>
      {TERMS.map(([h, p]) => (
        <section key={h} className="space-y-2">
          <h2 className="text-lg font-medium">{t(h)}</h2>
          <p>{t(p)}</p>
          {p === 'terms.content' && (
            <Link to="/privacy" className="text-primary underline">
              {t('legal.link_privacy')}
            </Link>
          )}
        </section>
      ))}
      <Details rows={[['legal.contact', legalInfo().contact]]} />
    </LegalFrame>
  )
}
