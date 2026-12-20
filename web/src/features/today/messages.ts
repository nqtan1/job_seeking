import { useI18n } from '@/i18n'
import { defineMessages } from '@/i18n/define'

const today = defineMessages({
  en: {
    'd.kicker': 'Your daybook',
    'd.ask': 'Ask the Assistant',
    'd.ask_hint': 'What should we work on? It starts a new work.',
    'd.ask_send': 'Start',
    'd.needs': 'Needs you',
    'd.needs_none': 'Nothing waits for you.',
    'd.needs_go': 'Ask something above.',
    'd.running': 'In progress',
    'd.running_none': 'Nothing is running.',
    'd.running_go': 'Open Work.',
    'd.results': 'Results',
    'd.results_none': 'No result came in this week.',
    'd.results_go': 'Set up a flow.',
    'd.day': 'The day',
    'd.day_none': 'No block planned.',
    'd.day_go': 'Link your calendar.',
    'd.expires': 'expires {when}',
    'd.review': 'Review',
    'd.review_step': 'Review: {step}',
    'd.review_run': 'Review this run',
    'd.flow': 'Flow',
    'd.work': 'Work',
  },
  fr: {
    'd.kicker': 'Votre journal',
    'd.ask': "Demander à l'Assistant",
    'd.ask_hint': 'Sur quoi travaille-t-on ? Cela ouvre un nouveau travail.',
    'd.ask_send': 'Commencer',
    'd.needs': 'Vous attend',
    'd.needs_none': 'Rien ne vous attend.',
    'd.needs_go': 'Posez une question ci-dessus.',
    'd.running': 'En cours',
    'd.running_none': 'Rien ne tourne.',
    'd.running_go': 'Ouvrir Travail.',
    'd.results': 'Résultats',
    'd.results_none': 'Aucun résultat cette semaine.',
    'd.results_go': 'Créer un flux.',
    'd.day': 'La journée',
    'd.day_none': 'Aucun créneau prévu.',
    'd.day_go': 'Reliez votre agenda.',
    'd.expires': 'expire {when}',
    'd.review': 'Relecture',
    'd.review_step': 'Relecture : {step}',
    'd.review_run': 'Relire cette exécution',
    'd.flow': 'Flux',
    'd.work': 'Travail',
  },
  vi: {
    'd.kicker': 'Sổ ngày của bạn',
    'd.ask': 'Hỏi Trợ lý',
    'd.ask_hint': 'Hôm nay làm gì? Câu hỏi mở một việc mới.',
    'd.ask_send': 'Bắt đầu',
    'd.needs': 'Cần bạn',
    'd.needs_none': 'Không có gì chờ bạn.',
    'd.needs_go': 'Hãy hỏi ở trên.',
    'd.running': 'Đang chạy',
    'd.running_none': 'Không có gì đang chạy.',
    'd.running_go': 'Mở Việc.',
    'd.results': 'Kết quả',
    'd.results_none': 'Tuần này chưa có kết quả.',
    'd.results_go': 'Tạo quy trình.',
    'd.day': 'Trong ngày',
    'd.day_none': 'Chưa có khung giờ nào.',
    'd.day_go': 'Liên kết lịch.',
    'd.expires': 'hết hạn {when}',
    'd.review': 'Duyệt',
    'd.review_step': 'Duyệt: {step}',
    'd.review_run': 'Duyệt lần chạy này',
    'd.flow': 'Quy trình',
    'd.work': 'Việc',
  },
})
type TodayKey = keyof (typeof today)['en']

/** The Today board's own words (en/fr/vi), loaded with its lazy chunk; `{name}` is filled in. */
export function useTodayText() {
  const { lang } = useI18n()
  return (key: TodayKey, vars?: Record<string, string>) =>
    Object.entries(vars ?? {}).reduce(
      (s, [k, v]) => s.replace(`{${k}}`, v),
      today[lang][key] as string,
    )
}
