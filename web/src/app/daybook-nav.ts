import { registerMessages, useI18n } from '@/i18n'
import { defineMessages } from '@/i18n/define'

/** The masthead's places (Daybook): where each leads; its name is `shell.<key>`. */
export const PLACES = [
  { to: '/', key: 'today', on: (p: string) => p === '/' },
  { to: '/work', key: 'work', on: (p: string) => /^\/work/.test(p) },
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

const shell = defineMessages({
  en: {
    'shell.today': 'Today',
    'shell.work': 'Work',
    'shell.jobs': 'Job search',
    'shell.library': 'Library',
    'shell.agents': 'Agents',
    'shell.automate': 'Automate',
    'shell.tools': 'Tools',
    'shell.inbox': 'Inbox',
    'shell.needYou': 'Inbox · {n} need you',
    'shell.search': 'Search and commands',
    'shell.settings': 'Settings',
    'shell.main': 'Main',
    'shell.skip': 'Skip to content',
  },
  fr: {
    'shell.today': "Aujourd'hui",
    'shell.work': 'Travail',
    'shell.jobs': "Recherche d'emploi",
    'shell.library': 'Bibliothèque',
    'shell.agents': 'Agents',
    'shell.automate': 'Automatiser',
    'shell.tools': 'Outils',
    'shell.inbox': 'Boîte de réception',
    'shell.needYou': 'Boîte de réception · {n} à traiter',
    'shell.search': 'Recherche et commandes',
    'shell.settings': 'Réglages',
    'shell.main': 'Principal',
    'shell.skip': 'Aller au contenu',
  },
  vi: {
    'shell.today': 'Hôm nay',
    'shell.work': 'Công việc',
    'shell.jobs': 'Tìm việc',
    'shell.library': 'Thư viện',
    'shell.agents': 'Agent',
    'shell.automate': 'Tự động hóa',
    'shell.tools': 'Công cụ',
    'shell.inbox': 'Hộp thư',
    'shell.needYou': 'Hộp thư · {n} cần bạn',
    'shell.search': 'Tìm kiếm và lệnh',
    'shell.settings': 'Cài đặt',
    'shell.main': 'Chính',
    'shell.skip': 'Chuyển đến nội dung',
  },
})
registerMessages(shell) // in the shared catalog too, so the key-parity checks cover it

type ShellKey = keyof (typeof shell)['en'] extends `shell.${infer K}` ? K : never

/** The masthead's words in the interface language. */
export function useShellWords() {
  const { lang } = useI18n()
  return (key: ShellKey) => shell[lang][`shell.${key}`]
}

/** Two initials from the display name, else from the e-mail's local part ("ada.n@x" gives "AN"). */
export function initials(name: string | null | undefined, email: string): string {
  const words = (name?.trim() || email.split('@')[0]).split(/[\s._-]+/).filter(Boolean)
  const letters = words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? '').slice(0, 2)
  return letters.toUpperCase() || '·'
}
