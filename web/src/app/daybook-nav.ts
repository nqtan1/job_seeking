import type { Lang } from '@/i18n'

/** The masthead's places (Daybook): where each leads, and its name per language.
 *  ponytail: kept here so the shell needs no change in the typed message catalog; move to messages with F-cards. */
export const PLACES = [
  { to: '/', key: 'today', on: (p: string) => p === '/' },
  { to: '/jobs', key: 'work', on: (p: string) => /^\/(jobs|radar|tracker|cv|letters)/.test(p) },
  {
    to: '/jobs',
    key: 'jobs',
    on: (p: string) => /^\/(jobs|radar|tracker|profile|cv-review|letters)/.test(p),
  },
  { to: '/library', key: 'library', on: (p: string) => /^\/(library|results)/.test(p) },
  { to: '/agents', key: 'agents', on: (p: string) => /^\/(agents|helpers)/.test(p) },
  { to: '/automate', key: 'automate', on: (p: string) => p.startsWith('/automat') },
  { to: '/tools', key: 'tools', on: (p: string) => /^\/(tools|agent-tools)/.test(p) },
] as const

export type PlaceKey = (typeof PLACES)[number]['key']
type Words = Record<
  PlaceKey | 'inbox' | 'needYou' | 'search' | 'settings' | 'main' | 'skip',
  string
>

export const WORDS: Record<Lang, Words> = {
  en: {
    today: 'Today',
    work: 'Work',
    jobs: 'Job search',
    library: 'Library',
    agents: 'Agents',
    automate: 'Automate',
    tools: 'Tools',
    inbox: 'Inbox',
    needYou: 'Inbox · {n} need you',
    search: 'Search and commands',
    settings: 'Settings',
    main: 'Main',
    skip: 'Skip to content',
  },
  fr: {
    today: "Aujourd'hui",
    work: 'Travail',
    jobs: "Recherche d'emploi",
    library: 'Bibliothèque',
    agents: 'Agents',
    automate: 'Automatiser',
    tools: 'Outils',
    inbox: 'Boîte de réception',
    needYou: 'Boîte de réception · {n} à traiter',
    search: 'Recherche et commandes',
    settings: 'Réglages',
    main: 'Principal',
    skip: 'Aller au contenu',
  },
  vi: {
    today: 'Hôm nay',
    work: 'Công việc',
    jobs: 'Tìm việc',
    library: 'Thư viện',
    agents: 'Agent',
    automate: 'Tự động hóa',
    tools: 'Công cụ',
    inbox: 'Hộp thư',
    needYou: 'Hộp thư · {n} cần bạn',
    search: 'Tìm kiếm và lệnh',
    settings: 'Cài đặt',
    main: 'Chính',
    skip: 'Chuyển đến nội dung',
  },
}

/** Two initials from the display name, else from the e-mail's local part ("ada.n@x" gives "AN"). */
export function initials(name: string | null | undefined, email: string): string {
  const words = (name?.trim() || email.split('@')[0]).split(/[\s._-]+/).filter(Boolean)
  const letters = words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? '').slice(0, 2)
  return letters.toUpperCase() || '·'
}
