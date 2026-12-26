import { useI18n } from '@/i18n'
import { defineMessages } from '@/i18n/define'

const voice = defineMessages({
  en: {
    'voice.mic': 'Dictate',
    'voice.note':
      'What you say goes to Google’s servers in the EU to be written down. The recording is not kept.',
    'voice.ok': 'OK',
    'voice.later': 'Not now',
    'voice.starting': 'Waiting for the microphone…',
    'voice.recording': 'Recording',
    'voice.writing': 'Writing down…',
    'voice.cancel': 'Cancel',
    'voice.done': 'Done',
    'voice.retry': 'Try again',
    'voice.close': 'Close',
    'voice.refused':
      'The microphone is blocked. Allow it for this site in your browser settings, then try again.',
    'voice.no_mic': 'No microphone was found. Plug one in, then try again.',
    'voice.broken':
      'The recording did not work. Close other apps that use the microphone, then try again.',
    'voice.nothing': 'Nothing was heard. Speak closer to the microphone and try again.',
    'voice.full':
      'The box is full, so the end of what you said was left out. Send this part first.',
    'voice.offline': 'The connection failed. Check your network, then try again.',
    'voice.limit': 'You reached today’s voice limit. You can still type, or come back tomorrow.',
    'voice.unverified':
      'Confirm your e-mail address first: open the link we sent you, then try again.',
    'voice.invalid': 'This recording could not be read. Record it again, in a shorter piece.',
    'voice.listen': 'Listen',
    'voice.stop': 'Stop listening',
    'voice.table': 'There is a table on the screen.',
    'voice.math': 'There is a formula on the screen.',
    'voice.formula': 'a formula on the screen',
  },
  fr: {
    'voice.mic': 'Dicter',
    'voice.note':
      'Ce que vous dites est envoyé aux serveurs de Google dans l’UE pour être écrit. L’enregistrement n’est pas conservé.',
    'voice.ok': 'D’accord',
    'voice.later': 'Pas maintenant',
    'voice.starting': 'En attente du micro…',
    'voice.recording': 'Enregistrement',
    'voice.writing': 'Transcription…',
    'voice.cancel': 'Annuler',
    'voice.done': 'Terminé',
    'voice.retry': 'Réessayer',
    'voice.close': 'Fermer',
    'voice.refused':
      'Le micro est bloqué. Autorisez-le pour ce site dans les réglages du navigateur, puis réessayez.',
    'voice.no_mic': 'Aucun micro trouvé. Branchez-en un, puis réessayez.',
    'voice.broken':
      'L’enregistrement n’a pas marché. Fermez les autres applications qui utilisent le micro, puis réessayez.',
    'voice.nothing': 'Rien n’a été entendu. Parlez plus près du micro et réessayez.',
    'voice.full':
      'La zone est pleine : la fin de ce que vous avez dit n’a pas été ajoutée. Envoyez d’abord ce texte.',
    'voice.offline': 'La connexion a échoué. Vérifiez votre réseau, puis réessayez.',
    'voice.limit':
      'Vous avez atteint la limite vocale du jour. Vous pouvez écrire, ou revenir demain.',
    'voice.unverified':
      'Confirmez d’abord votre adresse e-mail : ouvrez le lien que nous vous avons envoyé, puis réessayez.',
    'voice.invalid': 'Cet enregistrement est illisible. Recommencez, en plus court.',
    'voice.listen': 'Écouter',
    'voice.stop': 'Arrêter l’écoute',
    'voice.table': 'Un tableau est affiché à l’écran.',
    'voice.math': 'Une formule est affichée à l’écran.',
    'voice.formula': 'une formule à l’écran',
  },
  vi: {
    'voice.mic': 'Đọc để nhập',
    'voice.note':
      'Lời bạn nói được gửi đến máy chủ của Google tại EU để chép thành chữ. Bản ghi âm không được lưu.',
    'voice.ok': 'Đồng ý',
    'voice.later': 'Để sau',
    'voice.starting': 'Đang chờ micro…',
    'voice.recording': 'Đang ghi âm',
    'voice.writing': 'Đang chép lại…',
    'voice.cancel': 'Hủy',
    'voice.done': 'Xong',
    'voice.retry': 'Thử lại',
    'voice.close': 'Đóng',
    'voice.refused':
      'Micro đang bị chặn. Hãy cho phép trang này dùng micro trong cài đặt trình duyệt rồi thử lại.',
    'voice.no_mic': 'Không tìm thấy micro. Hãy cắm micro rồi thử lại.',
    'voice.broken': 'Không ghi âm được. Hãy đóng ứng dụng khác đang dùng micro rồi thử lại.',
    'voice.nothing': 'Không nghe thấy gì. Hãy nói gần micro hơn và thử lại.',
    'voice.full': 'Ô nhập đã đầy nên phần cuối lời bạn nói bị bỏ. Hãy gửi phần này trước.',
    'voice.offline': 'Mất kết nối. Hãy kiểm tra mạng rồi thử lại.',
    'voice.limit':
      'Bạn đã hết hạn mức giọng nói hôm nay. Bạn vẫn có thể gõ, hoặc quay lại ngày mai.',
    'voice.unverified':
      'Hãy xác nhận địa chỉ email trước: mở liên kết chúng tôi đã gửi, rồi thử lại.',
    'voice.invalid': 'Không đọc được bản ghi này. Hãy ghi lại, ngắn hơn.',
    'voice.listen': 'Nghe',
    'voice.stop': 'Dừng nghe',
    'voice.table': 'Có một bảng trên màn hình.',
    'voice.math': 'Có một công thức trên màn hình.',
    'voice.formula': 'một công thức trên màn hình',
  },
})
export type VoiceKey = keyof (typeof voice)['en']

/** The voice feature's own words (en/fr/vi). */
export function useVoiceText() {
  const { lang } = useI18n()
  return (key: VoiceKey): string => voice[lang][key]
}
