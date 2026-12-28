import { type Lang, registerMessages } from '@/i18n'
import { defineMessages } from '@/i18n/define'

/** Every reason code of docs/agent/daybook/01-contracts.md §5, in the three languages (in the
 *  shared catalog too, so the key-parity checks cover them). */
const reasons = defineMessages({
  en: {
    'reason.ok': 'Done.',
    'reason.parts_failed': 'None of the agents finished its part.',
    'reason.todo_open': 'Parts of its list were still open, so it went on.',
    'reason.by_person': 'You did this yourself.',
    'reason.by_flow': 'You built this flow, so it ran without asking you.',
    'reason.by_permission': 'Allowed by a permission you gave.',
    'reason.needs_review': 'Waiting for your review.',
    'reason.paused': 'The agent is paused.',
    'reason.hard_deny': 'This action is never allowed.',
    'reason.not_configured': 'This tool is not set up yet.',
    'reason.not_connected': 'The account is not connected.',
    'reason.above_level': 'This is above the agent’s level.',
    'reason.cap_reached': 'The daily limit is reached.',
    'reason.expired': 'This request expired.',
    'reason.unsafe_url': 'This address is not safe to open.',
    'reason.too_large': 'The content is too large.',
    'reason.timeout': 'It took too long.',
    'reason.upstream_down': 'The other service is not responding.',
    'reason.ai_blocked':
      'Blocked by the guardrail: this may be harmful, or is not supported. Say it another way.',
  },
  fr: {
    'reason.ok': 'Fait.',
    'reason.parts_failed': 'Aucun des agents n’a terminé sa partie.',
    'reason.todo_open': 'Des tâches de sa liste restaient à faire, il a donc continué.',
    'reason.by_person': 'Vous l’avez fait vous-même.',
    'reason.by_flow': 'Vous avez créé ce flux, il s’est donc exécuté sans vous demander.',
    'reason.by_permission': 'Autorisé par une permission que vous avez donnée.',
    'reason.needs_review': 'En attente de votre relecture.',
    'reason.paused': 'L’agent est en pause.',
    'reason.hard_deny': 'Cette action n’est jamais autorisée.',
    'reason.not_configured': 'Cet outil n’est pas encore configuré.',
    'reason.not_connected': 'Le compte n’est pas connecté.',
    'reason.above_level': 'Cela dépasse le niveau de l’agent.',
    'reason.cap_reached': 'La limite quotidienne est atteinte.',
    'reason.expired': 'Cette demande a expiré.',
    'reason.unsafe_url': 'Cette adresse n’est pas sûre à ouvrir.',
    'reason.too_large': 'Le contenu est trop volumineux.',
    'reason.timeout': 'Cela a pris trop de temps.',
    'reason.upstream_down': 'L’autre service ne répond pas.',
    'reason.ai_blocked':
      'Bloqué par le garde-fou : cela peut être dangereux ou n’est pas pris en charge. Reformulez.',
  },
  vi: {
    'reason.ok': 'Đã xong.',
    'reason.parts_failed': 'Không agent nào làm xong phần của mình.',
    'reason.todo_open': 'Danh sách còn việc dở nên nó làm tiếp.',
    'reason.by_person': 'Chính bạn đã thực hiện.',
    'reason.by_flow': 'Bạn đã tạo quy trình này nên nó chạy mà không cần hỏi bạn.',
    'reason.by_permission': 'Được phép theo quyền bạn đã cấp.',
    'reason.needs_review': 'Đang chờ bạn duyệt.',
    'reason.paused': 'Agent đang tạm dừng.',
    'reason.hard_deny': 'Hành động này không bao giờ được phép.',
    'reason.not_configured': 'Công cụ này chưa được thiết lập.',
    'reason.not_connected': 'Tài khoản chưa được kết nối.',
    'reason.above_level': 'Việc này vượt quá cấp độ của agent.',
    'reason.cap_reached': 'Đã đạt giới hạn hằng ngày.',
    'reason.expired': 'Yêu cầu này đã hết hạn.',
    'reason.unsafe_url': 'Địa chỉ này không an toàn để mở.',
    'reason.too_large': 'Nội dung quá lớn.',
    'reason.timeout': 'Mất quá nhiều thời gian.',
    'reason.upstream_down': 'Dịch vụ bên kia không phản hồi.',
    'reason.ai_blocked':
      'Đã bị lớp bảo vệ chặn: có thể gây hại hoặc không được hỗ trợ. Hãy diễn đạt lại.',
  },
})
registerMessages(reasons)

type Key = keyof (typeof reasons)['en']
export type ReasonCode = Key extends `reason.${infer C}` ? C : never

/** A code this app has words for (a newer server may send others). */
export const isReason = (code: string): code is ReasonCode => `reason.${code}` in reasons.en

/** Text for a code; an unknown code (a newer server) falls back to the raw code, never throws. */
export function reasonText(code: string, lang: Lang): string {
  return isReason(code) ? reasons[lang][`reason.${code}`] : code
}

/** Where the person fixes a reason, when there is such a place (a connection or the tool's settings
 *  on the Tools screen); undefined when nothing on a page fixes it. */
export function reasonFix(
  code: string,
  where: { tool?: string; provider?: string } = {},
): string | undefined {
  if (code === 'not_connected') return `/tools?connect=${where.provider ?? 'google'}`
  if (code === 'not_configured' && where.tool)
    return `/tools?tool=${encodeURIComponent(where.tool)}`
  return undefined
}
