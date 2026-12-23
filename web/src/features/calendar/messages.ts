import { useI18n } from '@/i18n'
import { defineMessages } from '@/i18n/define'

const calendar = defineMessages({
  en: {
    'c.title': 'Calendar',
    'c.view': 'View',
    'c.day': 'Day',
    'c.week': 'Week',
    'c.month': 'Month',
    'c.today': 'Today',
    'c.now': 'Now',
    'c.prev': 'Previous',
    'c.next': 'Next',
    'c.none': 'Nothing planned.',
    'c.connect': 'Connect Google Calendar to see your events here.',
    'c.connect_go': 'Open Tools.',
    'c.planned': 'planned',
    'c.more': '+{n} more',
    'c.open_day': 'Open {day}',
    'c.up_next': 'Next: {what}, {when}',
  },
  fr: {
    'c.title': 'Agenda',
    'c.view': 'Vue',
    'c.day': 'Jour',
    'c.week': 'Semaine',
    'c.month': 'Mois',
    'c.today': "Aujourd'hui",
    'c.now': 'Maintenant',
    'c.prev': 'Précédent',
    'c.next': 'Suivant',
    'c.none': 'Rien de prévu.',
    'c.connect': 'Reliez Google Agenda pour voir vos événements ici.',
    'c.connect_go': 'Ouvrir Outils.',
    'c.planned': 'prévu',
    'c.more': '+{n} autres',
    'c.open_day': 'Ouvrir {day}',
    'c.up_next': 'À venir : {what}, {when}',
  },
  vi: {
    'c.title': 'Lịch',
    'c.view': 'Chế độ xem',
    'c.day': 'Ngày',
    'c.week': 'Tuần',
    'c.month': 'Tháng',
    'c.today': 'Hôm nay',
    'c.now': 'Bây giờ',
    'c.prev': 'Trước',
    'c.next': 'Sau',
    'c.none': 'Chưa có gì được lên kế hoạch.',
    'c.connect': 'Liên kết Google Calendar để xem sự kiện của bạn ở đây.',
    'c.connect_go': 'Mở Công cụ.',
    'c.planned': 'đã lên kế hoạch',
    'c.more': '+{n} mục khác',
    'c.open_day': 'Mở {day}',
    'c.up_next': 'Sắp tới: {what}, {when}',
  },
})
type CalendarKey = keyof (typeof calendar)['en']

/** The agenda's own words (en/fr/vi), loaded with Today's lazy chunk; `{name}` is filled in. */
export function useCalendarText() {
  const { lang } = useI18n()
  return (key: CalendarKey, vars?: Record<string, string>) =>
    Object.entries(vars ?? {}).reduce(
      (s, [k, v]) => s.replace(`{${k}}`, v),
      calendar[lang][key] as string,
    )
}
