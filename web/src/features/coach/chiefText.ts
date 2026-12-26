import { useI18n } from '@/i18n'
import { defineMessages } from '@/i18n/define'

/** Words of the chief assistant (ADR 0090): the plan card, the Telegram hint, two starters. */
const chief = defineMessages({
  en: {
    'plan.steps': 'Steps',
    'plan.changes': 'Changes {name}',
    'plan.search': 'Search: {query}',
    'plan.job.find': 'Find up to 5 new offers',
    'plan.job.check': 'Check your fit with each one',
    'plan.job.prepare':
      'From {fit}/100: a letter, interview questions, CV advice and a tracker card',
    'plan.keep': 'Runs once now. Its schedule does not change.',
    'plan.none': 'No schedule: it runs once now, then when you ask.',
    'plan.hourly': 'Every hour',
    'plan.daily': 'Every day at {time} ({zone})',
    'plan.weekly': 'Every {day} at {time} ({zone})',
    'plan.ai': 'About {run} AI uses per run, at most {day} a day.',
    'plan.start': 'Start',
    'plan.apply': 'Apply',
    'plan.edit': 'To change it, write what to change.',
    'plan.saved': 'Saved. It runs at its next time, or you can run it from Automate.',
    'hint.telegram': 'Continue on your phone:',
    'hint.connect': 'connect Telegram',
    'hint.dismiss': 'Dismiss',
    'start.watch': 'Set up a job watch for me',
    'start.watch.send':
      'Set up a daily search for jobs that match my profile, and report the good ones to me.',
    'start.news': 'Set up a weekly briefing',
    'start.news.send':
      'Set up a weekly briefing on news in my field. Ask me what my field is if you do not know.',
  },
  fr: {
    'plan.steps': 'Étapes',
    'plan.changes': 'Modifie {name}',
    'plan.search': 'Recherche : {query}',
    'plan.job.find': 'Chercher jusqu’à 5 nouvelles offres',
    'plan.job.check': 'Évaluer votre adéquation avec chacune',
    'plan.job.prepare':
      'À partir de {fit}/100 : une lettre, des questions d’entretien, des conseils pour le CV et une fiche de suivi',
    'plan.keep': 'Une exécution maintenant. Sa planification ne change pas.',
    'plan.none': 'Sans planification : une exécution maintenant, puis à la demande.',
    'plan.hourly': 'Toutes les heures',
    'plan.daily': 'Tous les jours à {time} ({zone})',
    'plan.weekly': 'Chaque {day} à {time} ({zone})',
    'plan.ai': 'Environ {run} utilisations de l’IA par exécution, {day} au plus par jour.',
    'plan.start': 'Démarrer',
    'plan.apply': 'Appliquer',
    'plan.edit': 'Pour le changer, écrivez ce qu’il faut modifier.',
    'plan.saved':
      'Enregistré. Il s’exécutera à la prochaine heure prévue, ou lancez-le depuis Automatiser.',
    'hint.telegram': 'Continuez sur votre téléphone :',
    'hint.connect': 'connecter Telegram',
    'hint.dismiss': 'Masquer',
    'start.watch': 'Mettre en place une veille d’offres',
    'start.watch.send':
      'Mets en place une recherche quotidienne d’offres qui correspondent à mon profil, et signale-moi les bonnes.',
    'start.news': 'Mettre en place un point hebdomadaire',
    'start.news.send':
      'Mets en place un point hebdomadaire sur l’actualité de mon domaine. Demande-moi mon domaine si tu ne le connais pas.',
  },
  vi: {
    'plan.steps': 'Các bước',
    'plan.changes': 'Thay đổi {name}',
    'plan.search': 'Tìm kiếm: {query}',
    'plan.job.find': 'Tìm tối đa 5 tin tuyển dụng mới',
    'plan.job.check': 'Đánh giá mức phù hợp với từng tin',
    'plan.job.prepare': 'Từ {fit}/100: thư xin việc, câu hỏi phỏng vấn, góp ý CV và thẻ theo dõi',
    'plan.keep': 'Chạy một lần ngay bây giờ. Lịch chạy không thay đổi.',
    'plan.none': 'Không lên lịch: chạy một lần ngay, sau đó khi bạn yêu cầu.',
    'plan.hourly': 'Mỗi giờ',
    'plan.daily': 'Hằng ngày lúc {time} ({zone})',
    'plan.weekly': '{day} hằng tuần lúc {time} ({zone})',
    'plan.ai': 'Khoảng {run} lượt AI mỗi lần chạy, tối đa {day} lượt mỗi ngày.',
    'plan.start': 'Bắt đầu',
    'plan.apply': 'Áp dụng',
    'plan.edit': 'Muốn đổi, hãy viết điều cần đổi.',
    'plan.saved': 'Đã lưu. Sẽ chạy vào lần tới theo lịch, hoặc bạn chạy từ mục Tự động hóa.',
    'hint.telegram': 'Tiếp tục trên điện thoại:',
    'hint.connect': 'kết nối Telegram',
    'hint.dismiss': 'Ẩn',
    'start.watch': 'Thiết lập theo dõi việc làm',
    'start.watch.send':
      'Hãy thiết lập tìm kiếm hằng ngày các việc làm phù hợp với hồ sơ của tôi và báo cho tôi những tin tốt.',
    'start.news': 'Thiết lập bản tin hằng tuần',
    'start.news.send':
      'Hãy thiết lập bản tin hằng tuần về tin tức trong lĩnh vực của tôi. Nếu chưa biết lĩnh vực của tôi, hãy hỏi.',
  },
})

export function useChiefText() {
  const { lang } = useI18n()
  return (key: keyof (typeof chief)['en'], vars: Record<string, string | number> = {}) =>
    Object.entries(vars).reduce(
      (s, [k, v]) => s.replaceAll(`{${k}}`, String(v)),
      chief[lang][key] as string,
    )
}
