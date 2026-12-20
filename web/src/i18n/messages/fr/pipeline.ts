import type { pipeline } from '../pipeline'

export default {
  'pipeline.applied_toast': 'Marquée comme postulée',
  'pipeline.added_toast': 'Ajoutée à votre suivi',
  'pipeline.view': 'Voir dans le suivi',
  'pipeline.add': 'Ajouter au suivi',
  'pipeline.applied': 'J’ai postulé',
  'pipeline.apply_site': 'Postuler sur le site',
} satisfies Record<keyof typeof pipeline, string>
