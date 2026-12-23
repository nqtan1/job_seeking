import { Link, Outlet, useLocation } from 'react-router'
import { Leader } from '@/components/type/Leader'
import { useApplications } from '@/features/tracker/api'
import { useMe } from '@/lib/me'
import { type Key, useT } from '@/i18n'
import { cn } from 'cn'
import { useJobs } from './api'

/** The job search group's screens; each is its old page, `on` says which paths it holds. */
const TABS: { to: string; label: Key; on: RegExp }[] = [
  { to: '/jobs', label: 'jobs.offers', on: /^\/jobs/ },
  { to: '/radar', label: 'nav.radar', on: /^\/radar/ },
  { to: '/tracker', label: 'nav.applications', on: /^\/tracker/ },
  { to: '/profile', label: 'nav.cv', on: /^\/profile/ },
  { to: '/cv-review', label: 'nav.review', on: /^\/cv-review/ }, // with the CV review on
  { to: '/letters', label: 'nav.letters', on: /^\/letters/ },
]

const FOCUS =
  'rounded-(--control-radius) outline-offset-2 focus-visible:outline-2 focus-visible:outline-vermilion'

/** Layout route of the job search pages: the Daybook head (kicker, counts, the group's tabs) over the
 *  page. */
export function JobSearchFrame() {
  const t = useT()
  const { pathname } = useLocation()
  const jobs = useJobs().data?.length
  const apps = useApplications().data?.length
  const review = !!useMe().data?.cv_review_enabled
  return (
    <div className="flex flex-col gap-6 pane:h-full pane:min-h-0">
      <div className="flex shrink-0 flex-wrap items-end justify-between gap-x-8 border-b border-rule">
        <nav aria-label={t('nav.search')} className="max-w-full min-w-0">
          <ul className="t-caps flex flex-wrap gap-x-6">
            {TABS.filter((x) => x.to !== '/cv-review' || review).map((x) => {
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
        <div className="flex gap-6 pb-2">
          <Leader value={jobs ?? '…'}>{t('jobs.offers')}</Leader>
          <Leader value={apps ?? '…'}>{t('nav.applications')}</Leader>
        </div>
      </div>
      {/* the tabs stay put; the screen under them scrolls (the offers screen fits and scrolls its lists) */}
      <div className="min-h-0 flex-1 pane:overflow-y-auto lg:pr-1">
        <Outlet />
      </div>
    </div>
  )
}
