import { Link, Outlet, useLocation } from 'react-router'
import { Kicker } from '@/components/type/Kicker'
import { Leader } from '@/components/type/Leader'
import { useMe } from '@/features/settings/api'
import { useApplications } from '@/features/tracker/api'
import { type Key, useT } from '@/i18n'
import { PageLook } from '@/lib/pageLook'
import { DAYBOOK_SKIN } from '@/lib/ui'
import { cn } from 'cn'
import { useJobs } from './api'

/** The job search group's screens; each is its old page, `on` says which paths it holds. */
const TABS: { to: string; label: Key; on: RegExp }[] = [
  { to: '/jobs', label: 'jobs.offers', on: /^\/jobs/ },
  { to: '/radar', label: 'nav.radar', on: /^\/radar/ },
  { to: '/tracker', label: 'nav.applications', on: /^\/tracker/ },
  { to: '/profile', label: 'nav.cv', on: /^\/(profile|cv-review)/ },
  { to: '/letters', label: 'nav.letters', on: /^\/letters/ },
]

const FOCUS =
  'rounded-(--control-radius) outline-offset-2 focus-visible:outline-2 focus-visible:outline-vermilion'

/** Layout route of the job search pages. With `/me.daybook_ui`: the Daybook head (kicker, counts, the
 *  group's tabs) over the old page, whose `Page` draws a Daybook title and whose cards wear Daybook tokens. */
export function JobSearchFrame() {
  return useMe().data?.daybook_ui ? <Framed /> : <Outlet />
}

function Framed() {
  const t = useT()
  const { pathname } = useLocation()
  const jobs = useJobs().data?.length
  const apps = useApplications().data?.length
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-x-8 gap-y-2">
        <Kicker group="job" className="flex-1">
          {t('nav.search')}
        </Kicker>
        <div className="w-full space-y-1 sm:w-64">
          <Leader value={jobs ?? '…'}>{t('jobs.offers')}</Leader>
          <Leader value={apps ?? '…'}>{t('nav.applications')}</Leader>
        </div>
      </div>
      <nav aria-label={t('nav.search')}>
        <ul className="t-caps flex gap-6 overflow-x-auto border-b border-rule">
          {TABS.map((x) => {
            const here = x.on.test(pathname)
            return (
              <li key={x.to} className="shrink-0">
                <Link
                  to={x.to}
                  aria-current={here ? 'page' : undefined}
                  className={cn(
                    'inline-block min-h-11 border-b-2 pt-3 pb-2',
                    here
                      ? 'border-vermilion text-ink'
                      : 'border-transparent text-soft hover:text-ink',
                    FOCUS,
                  )}
                >
                  {t(x.label)}
                </Link>
              </li>
            )
          })}
        </ul>
      </nav>
      <PageLook.Provider value="daybook">
        <div className={DAYBOOK_SKIN}>
          <Outlet />
        </div>
      </PageLook.Provider>
    </div>
  )
}
