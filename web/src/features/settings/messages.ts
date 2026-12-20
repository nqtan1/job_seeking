import { useI18n } from '@/i18n'
import { defineMessages } from '@/i18n/define'

// Words of the Daybook Settings page only; the cards keep their `settings.*` words.
const daybook = defineMessages({
  en: {
    'set.lead': 'You, what the assistant remembers, how it looks, and your data.',
    'set.sections': 'Settings sections',
    'set.sec.you': 'You',
    'set.sec.memory': 'Memory',
    'set.sec.notices': 'Notices',
    'set.sec.look': 'Appearance',
    'set.sec.privacy': 'Privacy and data',
    'set.sec.security': 'Sign-in and security',
    'set.profile': 'Your profile comes from your CV.',
    'set.profile_link': 'Open your profile',
    'set.telegram': 'The inbox can also go to Telegram:',
    'set.telegram_link': 'set it up in Tools',
    'set.accounts': 'Outside accounts and keys live in',
    'set.accounts_link': 'Tools',
  },
  fr: {
    'set.lead': "Vous, ce que l'assistant retient, son apparence et vos données.",
    'set.sections': 'Sections des réglages',
    'set.sec.you': 'Vous',
    'set.sec.memory': 'Mémoire',
    'set.sec.notices': 'Notifications',
    'set.sec.look': 'Apparence',
    'set.sec.privacy': 'Confidentialité et données',
    'set.sec.security': 'Connexion et sécurité',
    'set.profile': 'Votre profil vient de votre CV.',
    'set.profile_link': 'Ouvrir votre profil',
    'set.telegram': 'La boîte de réception peut aussi aller sur Telegram :',
    'set.telegram_link': 'à configurer dans Outils',
    'set.accounts': 'Les comptes externes et les clés sont dans',
    'set.accounts_link': 'Outils',
  },
  vi: {
    'set.lead': 'Bạn, những gì trợ lý ghi nhớ, giao diện và dữ liệu của bạn.',
    'set.sections': 'Các mục cài đặt',
    'set.sec.you': 'Bạn',
    'set.sec.memory': 'Bộ nhớ',
    'set.sec.notices': 'Thông báo',
    'set.sec.look': 'Giao diện',
    'set.sec.privacy': 'Quyền riêng tư và dữ liệu',
    'set.sec.security': 'Đăng nhập và bảo mật',
    'set.profile': 'Hồ sơ của bạn được lấy từ CV.',
    'set.profile_link': 'Mở hồ sơ của bạn',
    'set.telegram': 'Hộp thư cũng có thể gửi tới Telegram:',
    'set.telegram_link': 'thiết lập trong Công cụ',
    'set.accounts': 'Tài khoản bên ngoài và khóa nằm trong',
    'set.accounts_link': 'Công cụ',
  },
})
export type DaybookSettingsKey = keyof (typeof daybook)['en']
export function useSettingsText() {
  const { lang } = useI18n()
  return (key: DaybookSettingsKey) => daybook[lang][key] as string
}
