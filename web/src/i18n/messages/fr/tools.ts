import type { tools } from '../tools'

export default {
  'tool.jobs.desc': 'Offres enregistrées et radar',
  'tool.tracker.desc': 'Chaque candidature, étape par étape',
  'tool.cv.desc': 'Profil, analyse et lettres',
  'tools.pack.career': 'Carrière',
  'tools.inputs': 'Prend',
  'tools.outputs': 'Donne',
  'tools.optional': 'facultatif',
  'tools.use_flow': 'Utiliser dans un flux',
  'tools.give_agent': 'Donner à un agent',
} satisfies Record<keyof typeof tools, string>
