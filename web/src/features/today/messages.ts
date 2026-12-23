import { useI18n } from '@/i18n'
import { defineMessages } from '@/i18n/define'

const today = defineMessages({
  en: {
    'd.ask': 'Ask the Assistant',
    'd.ask_full': 'Open the full chat',
    'd.needs': 'Needs you',
    'd.needs_none': 'Nothing waits for you.',
    'd.todo': 'Job search: to do',
    'd.todo_none': 'No interview or follow-up is due.',
    'd.todo_saved': 'Saved, not applied yet: {n}',
    'd.todo_go': 'Open the tracker',
    'd.running': 'In progress',
    'd.running_none': 'Nothing is running.',
    'd.running_go': 'Open Work.',
    'd.results': 'Results',
    'd.results_none': 'No result came in this week.',
    'd.results_go': 'Set up a flow.',
    'd.delete_ask': 'Confirm: delete this run and its result',
    'd.deleted': 'Result deleted.',
    'd.expires': 'expires {when}',
    'd.review': 'Review',
    'd.review_step': 'Review: {step}',
    'd.review_run': 'Review this run',
    'd.flow': 'Flow',
    'd.work': 'Work',
  },
  fr: {
    'd.ask': "Demander à l'Assistant",
    'd.ask_full': 'Ouvrir le chat en grand',
    'd.needs': 'Vous attend',
    'd.needs_none': 'Rien ne vous attend.',
    'd.todo': "Recherche d'emploi : à faire",
    'd.todo_none': 'Aucun entretien ni relance à prévoir.',
    'd.todo_saved': 'Enregistrées, pas encore postulées : {n}',
    'd.todo_go': 'Ouvrir le suivi',
    'd.running': 'En cours',
    'd.running_none': 'Rien ne tourne.',
    'd.running_go': 'Ouvrir Travail.',
    'd.results': 'Résultats',
    'd.results_none': 'Aucun résultat cette semaine.',
    'd.results_go': 'Créer un flux.',
    'd.delete_ask': 'Confirmer : supprimer cette exécution et son résultat',
    'd.deleted': 'Résultat supprimé.',
    'd.expires': 'expire {when}',
    'd.review': 'Relecture',
    'd.review_step': 'Relecture : {step}',
    'd.review_run': 'Relire cette exécution',
    'd.flow': 'Flux',
    'd.work': 'Travail',
  },
  vi: {
    'd.ask': 'Hỏi Trợ lý',
    'd.ask_full': 'Mở trang trò chuyện',
    'd.needs': 'Cần bạn',
    'd.needs_none': 'Không có gì chờ bạn.',
    'd.todo': 'Tìm việc: cần làm',
    'd.todo_none': 'Không có phỏng vấn hay lời nhắc nào đến hạn.',
    'd.todo_saved': 'Đã lưu, chưa ứng tuyển: {n}',
    'd.todo_go': 'Mở trang theo dõi',
    'd.running': 'Đang chạy',
    'd.running_none': 'Không có gì đang chạy.',
    'd.running_go': 'Mở Việc.',
    'd.results': 'Kết quả',
    'd.results_none': 'Tuần này chưa có kết quả.',
    'd.results_go': 'Tạo quy trình.',
    'd.delete_ask': 'Xác nhận: xóa lần chạy này và kết quả',
    'd.deleted': 'Đã xóa kết quả.',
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
