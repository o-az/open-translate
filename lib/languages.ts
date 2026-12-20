export interface LanguageOption {
  code: string
  name: string
  nativeName: string
}

export const LANGUAGES: readonly LanguageOption[] = [
  { code: 'ar', name: 'Arabic', nativeName: 'العربية' },
  { code: 'zh', name: 'Chinese (Simplified)', nativeName: '简体中文' },
  { code: 'zh-TW', name: 'Chinese (Traditional)', nativeName: '繁體中文' },
  { code: 'cs', name: 'Czech', nativeName: 'Čeština' },
  { code: 'da', name: 'Danish', nativeName: 'Dansk' },
  { code: 'nl', name: 'Dutch', nativeName: 'Nederlands' },
  { code: 'en', name: 'English', nativeName: 'English' },
  { code: 'fi', name: 'Finnish', nativeName: 'Suomi' },
  { code: 'fr', name: 'French', nativeName: 'Français' },
  { code: 'de', name: 'German', nativeName: 'Deutsch' },
  { code: 'el', name: 'Greek', nativeName: 'Ελληνικά' },
  { code: 'he', name: 'Hebrew', nativeName: 'עברית' },
  { code: 'hi', name: 'Hindi', nativeName: 'हिन्दी' },
  { code: 'hu', name: 'Hungarian', nativeName: 'Magyar' },
  { code: 'id', name: 'Indonesian', nativeName: 'Bahasa Indonesia' },
  { code: 'it', name: 'Italian', nativeName: 'Italiano' },
  { code: 'ja', name: 'Japanese', nativeName: '日本語' },
  { code: 'ko', name: 'Korean', nativeName: '한국어' },
  { code: 'no', name: 'Norwegian', nativeName: 'Norsk' },
  { code: 'pl', name: 'Polish', nativeName: 'Polski' },
  { code: 'pt', name: 'Portuguese', nativeName: 'Português' },
  { code: 'ro', name: 'Romanian', nativeName: 'Română' },
  { code: 'ru', name: 'Russian', nativeName: 'Русский' },
  { code: 'es', name: 'Spanish', nativeName: 'Español' },
  { code: 'sv', name: 'Swedish', nativeName: 'Svenska' },
  { code: 'th', name: 'Thai', nativeName: 'ไทย' },
  { code: 'tr', name: 'Turkish', nativeName: 'Türkçe' },
  { code: 'uk', name: 'Ukrainian', nativeName: 'Українська' },
  { code: 'vi', name: 'Vietnamese', nativeName: 'Tiếng Việt' }
] as const

export function normalizeLangCode(raw: string | undefined | null): string {
  if (!raw) return 'und'
  const cleaned = raw.trim().replaceAll('_', '-')
  if (!cleaned || cleaned.toLowerCase() === 'und') return 'und'

  const lower = cleaned.toLowerCase()
  if (lower === 'zh-tw' || lower === 'zh-hant' || lower.startsWith('zh-hant-')) {
    return 'zh-TW'
  }
  if (lower === 'zh' || lower === 'zh-cn' || lower === 'zh-hans' || lower.startsWith('zh-')) {
    return 'zh'
  }

  const primary = lower.split('-')[0]
  return primary || 'und'
}

export function getLanguageName(code: string): string {
  const normalized = normalizeLangCode(code)
  const found = LANGUAGES.find(lang => lang.code.toLowerCase() === normalized.toLowerCase())
  return found ? found.name : code.toUpperCase()
}

export function getBrowserDefaultLanguage(): string {
  const uiLang =
    typeof browser !== 'undefined' && browser.i18n?.getUILanguage
      ? browser.i18n.getUILanguage()
      : typeof navigator !== 'undefined'
        ? navigator.language
        : 'en'
  const normalized = normalizeLangCode(uiLang)
  const exists = LANGUAGES.some(lang => lang.code === normalized)
  return exists ? normalized : 'en'
}
