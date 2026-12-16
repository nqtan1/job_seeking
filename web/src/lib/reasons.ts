import type { Lang } from '@/i18n'

/** Every reason code of docs/agent/daybook/01-contracts.md §5, in the three languages. */
export const REASONS = {
  ok: { en: 'Done.', fr: 'Fait.', vi: 'Đã xong.' },
  by_person: {
    en: 'You did this yourself.',
    fr: 'Vous l’avez fait vous-même.',
    vi: 'Chính bạn đã thực hiện.',
  },
  by_flow: {
    en: 'You built this flow, so it ran without asking you.',
    fr: 'Vous avez créé ce flux, il s’est donc exécuté sans vous demander.',
    vi: 'Bạn đã tạo quy trình này nên nó chạy mà không cần hỏi bạn.',
  },
  by_permission: {
    en: 'Allowed by a permission you gave.',
    fr: 'Autorisé par une permission que vous avez donnée.',
    vi: 'Được phép theo quyền bạn đã cấp.',
  },
  needs_review: {
    en: 'Waiting for your review.',
    fr: 'En attente de votre relecture.',
    vi: 'Đang chờ bạn duyệt.',
  },
  paused: { en: 'The agent is paused.', fr: 'L’agent est en pause.', vi: 'Agent đang tạm dừng.' },
  hard_deny: {
    en: 'This action is never allowed.',
    fr: 'Cette action n’est jamais autorisée.',
    vi: 'Hành động này không bao giờ được phép.',
  },
  not_configured: {
    en: 'This tool is not set up yet.',
    fr: 'Cet outil n’est pas encore configuré.',
    vi: 'Công cụ này chưa được thiết lập.',
  },
  not_connected: {
    en: 'The account is not connected.',
    fr: 'Le compte n’est pas connecté.',
    vi: 'Tài khoản chưa được kết nối.',
  },
  above_level: {
    en: 'This is above the agent’s level.',
    fr: 'Cela dépasse le niveau de l’agent.',
    vi: 'Việc này vượt quá cấp độ của agent.',
  },
  cap_reached: {
    en: 'The daily limit is reached.',
    fr: 'La limite quotidienne est atteinte.',
    vi: 'Đã đạt giới hạn hằng ngày.',
  },
  expired: {
    en: 'This request expired.',
    fr: 'Cette demande a expiré.',
    vi: 'Yêu cầu này đã hết hạn.',
  },
  unsafe_url: {
    en: 'This address is not safe to open.',
    fr: 'Cette adresse n’est pas sûre à ouvrir.',
    vi: 'Địa chỉ này không an toàn để mở.',
  },
  too_large: {
    en: 'The content is too large.',
    fr: 'Le contenu est trop volumineux.',
    vi: 'Nội dung quá lớn.',
  },
  timeout: {
    en: 'It took too long.',
    fr: 'Cela a pris trop de temps.',
    vi: 'Mất quá nhiều thời gian.',
  },
  upstream_down: {
    en: 'The other service is not responding.',
    fr: 'L’autre service ne répond pas.',
    vi: 'Dịch vụ bên kia không phản hồi.',
  },
} as const satisfies Record<string, Record<Lang, string>>

export type ReasonCode = keyof typeof REASONS

/** Text for a code; an unknown code (a newer server) falls back to the raw code, never throws. */
export function reasonText(code: string, lang: Lang): string {
  return code in REASONS ? REASONS[code as ReasonCode][lang] : code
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
