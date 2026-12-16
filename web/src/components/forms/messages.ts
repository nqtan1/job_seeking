import { catalogs, useI18n, useT, type Key } from '@/i18n'
import { defineMessages } from '@/i18n/define'

const form = defineMessages({
  en: {
    'form.save': 'Save changes',
    'form.secret_set': 'Set. Leave empty to keep it.',
    'form.secret_unset': 'Not set yet.',
    'form.list_hint': 'One per line.',
    'form.required': 'required',
    'form.any': 'Not chosen',
    'form.err.required': 'This is needed.',
    'form.err.invalid': 'This value is not accepted.',
    'form.err.unknown': 'This setting does not exist any more.',
  },
  fr: {
    'form.save': 'Enregistrer',
    'form.secret_set': 'Défini. Laissez vide pour le garder.',
    'form.secret_unset': 'Pas encore défini.',
    'form.list_hint': 'Un par ligne.',
    'form.required': 'obligatoire',
    'form.any': 'Non choisi',
    'form.err.required': 'Ce champ est nécessaire.',
    'form.err.invalid': 'Cette valeur n’est pas acceptée.',
    'form.err.unknown': 'Ce réglage n’existe plus.',
  },
  vi: {
    'form.save': 'Lưu thay đổi',
    'form.secret_set': 'Đã đặt. Để trống để giữ nguyên.',
    'form.secret_unset': 'Chưa đặt.',
    'form.list_hint': 'Mỗi dòng một mục.',
    'form.required': 'bắt buộc',
    'form.any': 'Chưa chọn',
    'form.err.required': 'Mục này là bắt buộc.',
    'form.err.invalid': 'Giá trị này không được chấp nhận.',
    'form.err.unknown': 'Cài đặt này không còn tồn tại.',
  },
})
export type FormKey = keyof (typeof form)['en']

/** The form's own words (en/fr/vi), and a field label from its `label_key` (the key itself when no
 *  catalog loaded so far knows it: a new field never shows blank). */
export function useFormText() {
  const { lang } = useI18n()
  const t = useT()
  return {
    w: (key: FormKey) => form[lang][key] as string,
    label: (key: string) => (key in catalogs.en ? t(key as Key) : key),
  }
}
