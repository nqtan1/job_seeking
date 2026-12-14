import {
  Bot,
  Briefcase,
  FileText,
  FolderOpen,
  History,
  House,
  Kanban,
  Mail,
  MessageSquare,
  Workflow,
  type LucideIcon,
} from 'lucide-react'
import { SCREENS, type Tab } from '@/features/tools/screens'
import type { Key } from '@/i18n'

type Flags =
  { helpers_enabled?: boolean; cv_review_enabled?: boolean; results_enabled?: boolean } | undefined
/** A menu row: `on` says whether `path` belongs to it (ADR 0051 table, order ADR 0053); rows sharing a `group`
 *  sit together under its heading. */
type Item = {
  to: string
  label: Key
  icon: LucideIcon
  on: (path: string) => boolean
  group?: Key
}

const under = (path: string, to: string) =>
  to === '/' ? path === '/' : path === to || path.startsWith(`${to}/`)
const at =
  (...tos: string[]) =>
  (path: string) =>
    tos.some((to) => under(path, to))

const STUDIO_TABS: Tab[] = [
  { to: '/studio', label: 'nav.overview' },
  { to: '/helpers', label: 'nav.agents' },
  { to: '/automations', label: 'nav.flows' },
  { to: '/agent-tools', label: 'nav.tools' },
  { to: '/accounts', label: 'nav.accounts' },
]
const isRun = at('/automations/runs')

const HOME: Item = { to: '/', label: 'nav.today', icon: House, on: at('/') }
export const CHAT: Item = { to: '/chat', label: 'nav.chat', icon: MessageSquare, on: at('/chat') }
// /tools/:id is a Studio tool page, so it belongs to Agents.
const JOBS: Item = {
  to: '/jobs',
  label: 'nav.jobs',
  icon: Briefcase,
  on: at('/jobs', '/radar'),
}
const APPLICATIONS: Item = {
  to: '/tracker',
  label: 'nav.applications',
  icon: Kanban,
  on: at('/tracker'),
}
const CV: Item = {
  to: '/profile',
  label: 'nav.cv',
  icon: FileText,
  on: at('/profile', '/cv-review'),
}
const LETTERS: Item = { to: '/letters', label: 'nav.letters', icon: Mail, on: at('/letters') }
const RESULTS: Item = { to: '/results', label: 'nav.results', icon: FolderOpen, on: at('/results') }
const AGENTS: Item = {
  to: '/helpers',
  label: 'nav.agents',
  icon: Bot,
  on: (p) => p.startsWith('/tools/') || at('/helpers', '/studio', '/agent-tools', '/accounts')(p),
}
const FLOWS: Item = {
  to: '/automations',
  label: 'nav.flows',
  icon: Workflow,
  on: (p) => at('/automations')(p) && !isRun(p),
}
const ACTIVITY: Item = {
  to: '/activity',
  label: 'nav.activity',
  icon: History,
  on: (p) => at('/activity')(p) || isRun(p),
}

export const inPlace = (p: Item, path: string) => p.on(path)

const inGroup = (group: Key, items: Item[]) => items.map((i) => ({ ...i, group }))

/** The sidebar's rows under the Ask button, for this account (feature flags come from `/me`). */
export const navFor = (me: Flags): Item[] => [
  HOME,
  ...(me?.helpers_enabled ? inGroup('nav.automate', [AGENTS, FLOWS, ACTIVITY]) : []),
  ...inGroup('nav.search', [JOBS, APPLICATIONS, CV, LETTERS]),
  ...(me?.results_enabled ? [RESULTS] : []),
]

/** The phone bar, before its Menu button. */
export const PHONE: Item[] = [HOME, JOBS, CHAT, APPLICATIONS]

/** The tab row of the page holding `path` (Review only when CV review is on). A run page has none. */
export const tabsFor = (me: Flags, path: string) => {
  if (isRun(path)) return undefined
  return [...SCREENS.map((s) => s.tabs ?? []), STUDIO_TABS]
    .find((row) => row.some((t) => under(path, t.to)))
    ?.filter((t) => t.to !== '/cv-review' || me?.cv_review_enabled)
}
