import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { buttonVariants } from '@/components/ui/button'
import { Rule } from '@/components/type/Rule'
import { PublicFrame } from '@/features/auth/PublicFrame'
import { PUBLIC_FRAME } from '@/features/auth/lib'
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
    <PublicFrame
      action={
        <Link to="/signin" className={buttonVariants({ variant: 'outline' })}>
          {t('auth.sign_in')}
        </Link>
      }
    >
      <main className={`${PUBLIC_FRAME} flex-1 py-8 md:py-12`}>
        <div className="max-w-2xl space-y-6">
          <h1 className="t-display-l">{t(title)}</h1>
          <Rule kind="double" />
          {children}
          <LegalLinks className="text-sm text-vermilion" />
        </div>
      </main>
    </PublicFrame>
  )
}

export function LegalNoticePage() {
  const t = useT()
  const info = legalInfo()
  return (
    <LegalFrame title="legal.title">
      <p className="text-sm text-muted-foreground">{t('legal.intro')}</p>
      <section className="space-y-2">
        <h2 className="font-display text-2xl">{t('legal.h_publisher')}</h2>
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
        <h2 className="font-display text-2xl">{t('legal.h_host')}</h2>
        <p>{info.host || t('legal.host')}</p>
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
  const { ai, contact } = legalInfo()
  return (
    <LegalFrame title="terms.title">
      <p className="text-sm text-muted-foreground">{t('legal.updated')}</p>
      {TERMS.map(([h, p]) => (
        <section key={h} className="space-y-2">
          <h2 className="font-display text-2xl">{t(h)}</h2>
          <p>{p === 'terms.ai' && ai ? t('terms.ai_named', { ai }) : t(p)}</p>
          {p === 'terms.content' && (
            <Link to="/privacy" className="text-primary underline">
              {t('legal.link_privacy')}
            </Link>
          )}
        </section>
      ))}
      <Details rows={[['legal.contact', contact]]} />
    </LegalFrame>
  )
}
