import { defineMessages } from '../define'

// Results library (ADR 0046): loaded with its lazy chunk, never in the first bundle.
export const results = defineMessages({
  en: {
    'results.rate': 'Was this useful?',
    'results.rate.up': 'Good result',
    'results.rate.down': 'Bad result',
    'results.rate.note': 'Note for the next run (optional)',
    'results.rate.save': 'Save note',
    'results.rate.saved': 'Saved',
    'results.keep': 'Keep',
    'results.keep.hint': 'Save this result as a note in the Library, so it is never swept.',
    'results.keep.title': 'Run result, {date}',
    'results.keep.done': 'Kept in the Library',
  },
  fr: {
    'results.rate': 'Ce résultat est-il utile ?',
    'results.rate.up': 'Bon résultat',
    'results.rate.down': 'Mauvais résultat',
    'results.rate.note': 'Remarque pour la prochaine exécution (facultatif)',
    'results.rate.save': 'Enregistrer la remarque',
    'results.rate.saved': 'Enregistré',
    'results.keep': 'Garder',
    'results.keep.hint':
      'Enregistrer ce résultat comme note dans la Bibliothèque, pour qu’il ne soit jamais effacé.',
    'results.keep.title': 'Résultat d’exécution, {date}',
    'results.keep.done': 'Gardé dans la Bibliothèque',
  },
  vi: {
    'results.rate': 'Kết quả này có hữu ích không?',
    'results.rate.up': 'Kết quả tốt',
    'results.rate.down': 'Kết quả chưa tốt',
    'results.rate.note': 'Ghi chú cho lần chạy sau (không bắt buộc)',
    'results.rate.save': 'Lưu ghi chú',
    'results.rate.saved': 'Đã lưu',
    'results.keep': 'Giữ lại',
    'results.keep.hint': 'Lưu kết quả này thành ghi chú trong Thư viện để không bị xóa.',
    'results.keep.title': 'Kết quả lần chạy, {date}',
    'results.keep.done': 'Đã giữ trong Thư viện',
  },
})
