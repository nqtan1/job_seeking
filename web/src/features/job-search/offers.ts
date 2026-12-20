import type { components } from '@/lib/api/schema'
import { postingAgeDays } from './age'
import type { Job } from './api'

export type Hit = components['schemas']['UnifiedJobSearchResult']
export type Fit = components['schemas']['FitAnalysisOut']

/** One offer in the workspace: a saved job (maybe with a fit analysis) or a search hit. */
export type Offer = {
  key: string
  title: string
  company: string
  place: string
  contract: string
  pay: string
  posted: string | null
  remote: boolean
  summary: string
  job?: Job
  hit?: Hit
  fit?: Fit
  /** Saved jobs only: letters written and furthest step (stageOf). */
  letters?: number
  stage?: number
}

const REMOTE = /remote|t[ée]l[ée]travail|hybrid|hybride|distance|từ xa/i
const clip = (s: string, n = 420) => (s.length > n ? `${s.slice(0, n).trimEnd()}…` : s)

export function fromJob(job: Job, fit?: Fit, letters = 0, status?: string): Offer {
  const d = job.data
  return {
    key: job.id,
    title: d.title,
    company: d.company.name?.trim() ?? '',
    place: d.badges.location?.trim() || d.company.address?.trim() || '',
    contract: d.badges.contract_type?.trim() ?? '',
    pay: d.badges.salary?.trim() ?? '',
    posted: d.source_meta.posted_on ?? null,
    remote: REMOTE.test(d.badges.remote_policy ?? ''),
    summary: clip(
      d.missions?.length ? d.missions.slice(0, 4).join(' ') : (d.job_description_text ?? ''),
    ),
    job,
    fit,
    letters,
    stage: stageOf(!!fit, letters > 0, status),
  }
}

export function fromHit(hit: Hit): Offer {
  return {
    key: `hit:${hit.id}`,
    title: hit.title,
    company: hit.company?.trim() ?? '',
    place: hit.location?.trim() ?? '',
    contract: (hit.contract_type_label || hit.contract_type || '').trim(),
    pay: hit.salary_label?.trim() ?? '',
    posted: hit.date ?? null,
    remote: REMOTE.test(hit.work_mode ?? ''),
    summary: clip(hit.description ?? ''),
    hit,
  }
}

export type Risk = 'low' | 'check'
/** Points to check from the fit analysis' gaps (skills, seniority...), null without an analysis.
 *  Not a scam signal: never called "risky" (that needs the red-flag checker). */
export function riskOf(o: Offer): { level: Risk; count: number } | null {
  if (!o.fit) return null
  const count = o.fit.data.gaps.length
  return { level: count === 0 ? 'low' : 'check', count }
}

export type Range = 'all' | 'today' | '7' | '30'
export const RANGES: Range[] = ['all', 'today', '7', '30']
export type Status = 'fit' | 'letter' | 'applied' | 'interview'
export const STATUSES: Status[] = ['fit', 'letter', 'applied', 'interview']
const STATUS_OK: Record<Status, (o: Offer) => boolean> = {
  fit: (o) => !!o.fit,
  letter: (o) => !!o.letters,
  applied: (o) => (o.stage ?? 0) >= 3,
  interview: (o) => o.stage === 4,
}
export const statusCount = (offers: Offer[], s: Status) => offers.filter(STATUS_OK[s]).length

export type Filters = {
  contract?: string
  recent?: boolean
  remote?: boolean
  fit70?: boolean
  status?: Status
  range?: Range
}

/** The chips worth showing for these offers: a chip that can only ever match nothing is hidden. */
export function chipsFor(offers: Offer[]) {
  const fits = offers.some((o) => o.fit)
  return {
    contracts: [...new Set(offers.map((o) => o.contract).filter(Boolean))].slice(0, 4),
    recent: offers.some((o) => o.posted),
    remote: offers.some((o) => o.remote),
    fit70: fits,
  }
}

export function applyFilters(offers: Offer[], f: Filters, now = new Date()): Offer[] {
  return offers.filter((o) => {
    const age = postingAgeDays(o.posted, now)
    return (
      (!f.contract || o.contract === f.contract) &&
      (!f.recent || (age !== null && age <= 3)) &&
      (!f.remote || o.remote) &&
      (!f.fit70 || (o.fit?.score ?? 0) >= 70) &&
      (!f.status || STATUS_OK[f.status](o)) &&
      (!f.range || f.range === 'all' || (!!dateOf(o) && inRange(dateOf(o)!, f.range, now)))
    )
  })
}

export const metaLine = (o: Offer, extra: string[] = []) =>
  [o.company, o.place, o.contract, o.pay, ...extra].filter(Boolean).join(' · ')

/** When a saved job was added, else when a search hit was posted. */
const dateOf = (o: Offer) => o.job?.created_at ?? o.posted

const SUFFIX = /\s(sa|sas|sarl|inc|group|groupe)$/
// France Travail's stand-in for a hidden employer: never a real company.
const PLACEHOLDERS = new Set(['entreprise non divulguee'])

/** Merge key for an employer name, or null when unknown. Only TRAILING legal words are dropped. */
function companyKey(name: string | null | undefined): string | null {
  let n = (name ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\./g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
  if (!n || PLACEHOLDERS.has(n)) return null
  while (SUFFIX.test(n)) n = n.replace(SUFFIX, '')
  return n
}

/** Whole local calendar days between `iso` and `now` (0 = today). */
function daysAgo(iso: string, now = new Date()): number {
  const start = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  return Math.round((start(now) - start(new Date(iso))) / 86_400_000)
}

function inRange(iso: string, range: Range, now = new Date()): boolean {
  if (range === 'all') return true
  const d = daysAgo(iso, now)
  return range === 'today' ? d <= 0 : d < Number(range)
}

/** Furthest step reached: 0 saved, 1 fit checked, 2 letter, 3 applied, 4 interview. */
function stageOf(hasFit: boolean, hasLetter: boolean, status?: string): number {
  if (status === 'interview' || status === 'offer') return 4
  if (status && status !== 'to_apply') return 3
  return hasLetter ? 2 : hasFit ? 1 : 0
}

/** Offers by employer, in list order; the shortest spelling names the group ("Thales" over
 *  "THALES SA"). An unknown employer groups under key "~" with an empty label. */
export function byCompany(offers: Offer[]): { key: string; label: string; offers: Offer[] }[] {
  const groups = new Map<string, { key: string; label: string; offers: Offer[] }>()
  for (const o of offers) {
    const key = companyKey(o.company) ?? '~'
    const g = groups.get(key) ?? { key, label: key === '~' ? '' : o.company, offers: [] }
    if (key !== '~' && o.company.length < g.label.length) g.label = o.company
    g.offers.push(o)
    groups.set(key, g)
  }
  return [...groups.values()]
}

/** Best fit first, or as loaded (newest first); offers without a fit come last. */
export const sorted = (offers: Offer[], by: 'new' | 'fit') =>
  by === 'fit' ? offers.sort((a, b) => (b.fit?.score ?? -1) - (a.fit?.score ?? -1)) : offers
