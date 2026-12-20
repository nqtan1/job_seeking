import { beforeAll, describe, expect, it } from 'vitest'
import '@/features/helpers/lib'
import '@/app/daybook-nav' // registered catalogs: the key-parity checks cover them
import '@/components/agent/messages'
import '@/lib/reasons'
import { LANGS, catalogs, currentLang, loadLang, setLang, translate } from '@/i18n'

const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

it('loads a language when the user switches to it, keeping the current one meanwhile', async () => {
  expect(catalogs.vi['lang.label']).toBeUndefined() // only English ships in the bundle
  setLang('vi')
  expect(currentLang()).toBe('en')
  await vi.waitFor(() => expect(currentLang()).toBe('vi'))
  expect(translate('vi', 'lang.label')).toBe('Ngôn ngữ')
  setLang('en')
  expect(currentLang()).toBe('en') // a loaded language switches at once
})

describe('i18n catalogs', () => {
  beforeAll(() => Promise.all([loadLang('fr'), loadLang('vi')]))

  it('has the same keys and the same {placeholders} in every language', () => {
    for (const [key, text] of Object.entries(catalogs.en)) {
      for (const lang of LANGS) {
        const other = catalogs[lang][key]
        expect(other, `${lang} is missing ${key}`).toBeTruthy()
        expect(vars(other), `${lang}:${key} placeholders`).toEqual(vars(text))
      }
    }
  })

  it('has no long French or Vietnamese text left identical to the English one', () => {
    const same = Object.entries(catalogs.en).filter(
      ([k, t]) => t.length > 24 && (catalogs.fr[k] === t || catalogs.vi[k] === t),
    )
    expect(same.map(([k]) => k)).toEqual([])
  })

  it('fills variables and reads each language', () => {
    expect(translate('en', 'err.request_id', { id: 'abc' })).toBe('request id: abc')
    expect(translate('vi', 'lang.label')).toBe('Ngôn ngữ')
  })
})
