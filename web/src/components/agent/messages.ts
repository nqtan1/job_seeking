import { registerMessages, useI18n } from '@/i18n'
import { defineMessages } from '@/i18n/define'

/** The agent components' words: levels, and a review's answers and forms (flows and sessions). */
const agent = defineMessages({
  en: {
    'agent.level.0': 'Read only',
    'agent.level.1': 'Research',
    'agent.level.2': 'Draft',
    'agent.level.3': 'Act with my OK',
    'agent.level.4': 'Act within my permissions',
    'agent.review.title': 'Review',
    'agent.review.what': 'What will happen',
    'agent.review.approve': 'Approve',
    'agent.review.edit': 'Edit',
    'agent.review.reject': 'Reject',
    'agent.review.edit_value': 'Edit the text',
    'agent.review.approve_edited': 'Approve this version',
    'agent.review.note': 'What is wrong? (optional, used by the next run)',
    'agent.review.reject_confirm': 'Reject this result',
    'agent.review.back': 'Back',
    'agent.review.sending': 'Sending your decision…',
    'agent.review.gone': 'This review no longer waits: it was decided or has expired.',
  },
  fr: {
    'agent.level.0': 'Lecture seule',
    'agent.level.1': 'Recherche',
    'agent.level.2': 'Brouillon',
    'agent.level.3': 'Agir avec mon accord',
    'agent.level.4': 'Agir dans mes autorisations',
    'agent.review.title': 'Relecture',
    'agent.review.what': 'Ce qui va se passer',
    'agent.review.approve': 'Approuver',
    'agent.review.edit': 'Modifier',
    'agent.review.reject': 'Rejeter',
    'agent.review.edit_value': 'Modifier le texte',
    'agent.review.approve_edited': 'Approuver cette version',
    'agent.review.note': 'Qu’est-ce qui ne va pas ? (facultatif, repris à la prochaine exécution)',
    'agent.review.reject_confirm': 'Rejeter ce résultat',
    'agent.review.back': 'Retour',
    'agent.review.sending': 'Envoi de votre décision…',
    'agent.review.gone': "Cette relecture n'attend plus : elle a été traitée ou a expiré.",
  },
  vi: {
    'agent.level.0': 'Chỉ đọc',
    'agent.level.1': 'Nghiên cứu',
    'agent.level.2': 'Soạn thảo',
    'agent.level.3': 'Hành động khi tôi đồng ý',
    'agent.level.4': 'Hành động trong phạm vi quyền của tôi',
    'agent.review.title': 'Duyệt',
    'agent.review.what': 'Điều sẽ xảy ra',
    'agent.review.approve': 'Phê duyệt',
    'agent.review.edit': 'Chỉnh sửa',
    'agent.review.reject': 'Từ chối',
    'agent.review.edit_value': 'Sửa văn bản',
    'agent.review.approve_edited': 'Phê duyệt bản này',
    'agent.review.note': 'Chưa đạt ở đâu? (không bắt buộc, lần chạy sau sẽ dùng)',
    'agent.review.reject_confirm': 'Từ chối kết quả này',
    'agent.review.back': 'Quay lại',
    'agent.review.sending': 'Đang gửi quyết định của bạn…',
    'agent.review.gone': 'Mục duyệt này không còn chờ nữa: đã được xử lý hoặc đã hết hạn.',
  },
})
registerMessages(agent) // in the shared catalog too, so the key-parity checks cover it

export type AgentKey = keyof (typeof agent)['en']

export function useAgentText() {
  const { lang } = useI18n()
  return (key: AgentKey) => agent[lang][key]
}
