import { APP_NAME } from '@/lib/brand'
import type { settings } from '../settings'

export default {
  'settings.title': 'Paramètres',
  'settings.description': 'Votre compte, vos données.',
  'settings.denied': 'Nous n’avons pas pu confirmer votre identité, rien n’a donc été fait.',
  'settings.account': 'Compte',
  'settings.sec.account': 'Compte et connexion',
  'settings.sec.assistant': 'Assistant',
  'settings.sec.privacy': 'Confidentialité et données',
  'settings.signed_in_as': 'Connecté(e) en tant que {email}',
  'settings.plan': 'Formule',
  'settings.free': 'Gratuite',
  'settings.plan_hint': 'Des formules payantes arrivent bientôt.',
  'settings.rem.title': 'Rappels par e-mail',
  'settings.memory.title': 'Mémoire',
  'settings.memory.desc':
    'L’assistant et les agents que vous autorisez les utilisent. Jamais montrés à qui que ce soit d’autre.',
  'settings.memory.empty':
    'Rien pour l’instant. Demandez à l’assistant de retenir quelque chose, ou ajoutez-le ci-dessous.',
  'settings.memory.add_label': 'Ajouter un élément',
  'settings.memory.add': 'Ajouter',
  'settings.memory.save': 'Enregistrer',
  'settings.memory.cancel': 'Annuler',
  'settings.memory.edit_aria': 'Modifier « {text} »',
  'settings.memory.delete': 'Supprimer',
  'settings.rem.desc':
    'Un court e-mail le matin lorsqu’une candidature reste sans réponse depuis une semaine, ou qu’un entretien a lieu dans 3 jours ou 1 jour. Rien d’autre, et jamais de publicité.',
  'settings.rem.send': 'M’envoyer des rappels',
  'settings.rem.goal':
    'Objectif du lundi : mentionner 3 candidatures de qualité par semaine (pas de séries, pas de pression)',
  'settings.ai.title': 'Activité de l’IA',
  'settings.ai.desc':
    'Quand vous utilisez l’IA (lecture du CV, adéquation, lettres, assistant), le texte nécessaire est envoyé au fournisseur d’IA pour cette seule requête. Ci-dessous, les derniers appels effectués pour vous : ce qui a été utilisé, jamais votre texte.',
  'settings.ai.none': 'Aucun appel IA pour l’instant.',
  'settings.ai.failed': ' (échec)',
  'settings.ai.row': '{when} · {tokens} tokens',
  'settings.export.title': 'Exporter vos données',
  'settings.export.desc':
    'Un ZIP avec votre profil, vos offres, vos lettres et vos candidatures. Le lien expire, téléchargez-le donc tout de suite.',
  'settings.export.preparing': 'Préparation de votre export…',
  'settings.export.request': 'Demander l’export',
  'settings.export.failed': 'L’export a échoué. Veuillez réessayer.',
  'settings.export.download': 'Télécharger votre export (ZIP)',
  'settings.sessions.title': 'Se déconnecter de tous les appareils',
  'settings.sessions.desc':
    'Met fin à toutes les sessions de votre compte, y compris celle-ci. Les autres appareils sont déconnectés immédiatement.',
  'settings.sessions.button': 'Se déconnecter partout',
  'settings.delete.title': 'Supprimer votre compte',
  'settings.delete.desc':
    'Supprime définitivement votre profil, vos offres, vos lettres, vos candidatures et vos fichiers, ainsi que votre connexion. Cette action est irréversible.',
  'settings.delete.confirm': 'Saisissez {word} pour confirmer',
  'settings.delete.deleting': 'Suppression…',
  'settings.delete.button': 'Supprimer mon compte',
  'analytics.label': 'Statistiques d’utilisation',
  'analytics.ask': `Nous aider à améliorer ${APP_NAME} avec des statistiques d’utilisation anonymes ?`,
  'analytics.more': 'En savoir plus',
  'analytics.accept': 'Accepter',
  'analytics.decline': 'Non merci',
  'analytics.desc':
    'Des comptages anonymes des étapes utilisées (par exemple « lettre créée »), jamais votre contenu. Envoyés à PostHog dans l’UE.',
  'analytics.share': 'Partager des statistiques d’utilisation anonymes',
} satisfies Record<keyof typeof settings, string>
