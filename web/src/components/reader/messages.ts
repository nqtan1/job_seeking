import { useI18n } from '@/i18n'
import { defineMessages } from '@/i18n/define'

const reader = defineMessages({
  en: {
    'reader.label': 'Document viewer',
    'reader.toolbar': 'Viewer controls',
    'reader.fit_page': 'Whole page',
    'reader.fit_width': 'Page width',
    'reader.zoom_in': 'Zoom in',
    'reader.zoom_out': 'Zoom out',
    'reader.prev': 'Previous page',
    'reader.next': 'Next page',
    'reader.page_of': 'Page {n} of {total}',
    'reader.loading': 'Loading document…',
    'reader.empty': 'This document has no pages to show.',
    'reader.web_title': 'Saved web page',
    'reader.no_text': 'This file has no selectable text.',
  },
  fr: {
    'reader.label': 'Visionneuse de document',
    'reader.toolbar': 'Commandes de la visionneuse',
    'reader.fit_page': 'Page entière',
    'reader.fit_width': 'Largeur de page',
    'reader.zoom_in': 'Agrandir',
    'reader.zoom_out': 'Réduire',
    'reader.prev': 'Page précédente',
    'reader.next': 'Page suivante',
    'reader.page_of': 'Page {n} sur {total}',
    'reader.loading': 'Chargement du document…',
    'reader.empty': 'Ce document n’a aucune page à afficher.',
    'reader.web_title': 'Page web enregistrée',
    'reader.no_text': 'Ce fichier n’a aucun texte sélectionnable.',
  },
  vi: {
    'reader.label': 'Trình xem tài liệu',
    'reader.toolbar': 'Điều khiển trình xem',
    'reader.fit_page': 'Cả trang',
    'reader.fit_width': 'Vừa chiều rộng',
    'reader.zoom_in': 'Phóng to',
    'reader.zoom_out': 'Thu nhỏ',
    'reader.prev': 'Trang trước',
    'reader.next': 'Trang sau',
    'reader.page_of': 'Trang {n} / {total}',
    'reader.loading': 'Đang tải tài liệu…',
    'reader.empty': 'Tài liệu này không có trang nào để hiển thị.',
    'reader.web_title': 'Trang web đã lưu',
    'reader.no_text': 'Tệp này không có văn bản để chọn.',
  },
})
type Key = keyof (typeof reader)['en']

/** The reader's own words (en/fr/vi), kept beside it so the viewer ships as one lazy chunk. */
export function useReaderText() {
  const { lang } = useI18n()
  return (key: Key, vars?: Record<string, string | number>) =>
    Object.entries(vars ?? {}).reduce(
      (s, [k, v]) => s.replace(`{${k}}`, String(v)),
      reader[lang][key] as string,
    )
}
