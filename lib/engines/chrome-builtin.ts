import { normalizeLangCode } from '#lib/languages.ts'
import { preserveOuterWhitespace } from '#lib/prompt.ts'

interface ChromeTranslatorInstance {
  translate(input: string): Promise<string>
  destroy?: () => void
}

interface ChromeTranslatorStatic {
  availability(options: {
    sourceLanguage: string
    targetLanguage: string
  }): Promise<'unavailable' | 'downloadable' | 'downloading' | 'available'>
  create(options: {
    sourceLanguage: string
    targetLanguage: string
    monitor?: (monitor: EventTarget) => void
  }): Promise<ChromeTranslatorInstance>
}

function getTranslatorApi(): ChromeTranslatorStatic | null {
  const globalObj = globalThis as unknown as { Translator?: ChromeTranslatorStatic }
  return typeof globalObj.Translator === 'object' && globalObj.Translator !== null
    ? globalObj.Translator
    : null
}

export function isChromeBuiltinTranslatorSupported(): boolean {
  return getTranslatorApi() !== null
}

export async function checkChromeBuiltinAvailability(
  sourceLanguage: string,
  targetLanguage: string
): Promise<'unsupported' | 'unavailable' | 'downloadable' | 'downloading' | 'available'> {
  const api = getTranslatorApi()
  if (!api) return 'unsupported'

  const source = normalizeLangCode(sourceLanguage)
  const target = normalizeLangCode(targetLanguage)
  if (source === 'und' || source === target) return 'available'

  try {
    return await api.availability({
      sourceLanguage: source,
      targetLanguage: target
    })
  } catch {
    return 'unavailable'
  }
}

const translatorPool = new Map<string, Promise<ChromeTranslatorInstance>>()

async function getOrCreateTranslator(
  sourceLanguage: string,
  targetLanguage: string
): Promise<ChromeTranslatorInstance> {
  const api = getTranslatorApi()
  if (!api) {
    throw new Error('Chrome built-in Translator API is not supported in this browser.')
  }

  const source = normalizeLangCode(sourceLanguage)
  const target = normalizeLangCode(targetLanguage)
  const effectiveSource = source === 'und' ? 'en' : source
  const key = `${effectiveSource}->${target}`

  let existing = translatorPool.get(key)
  if (!existing) {
    existing = api.create({
      sourceLanguage: effectiveSource,
      targetLanguage: target
    })
    translatorPool.set(key, existing)
    existing.catch(() => {
      translatorPool.delete(key)
    })
  }

  return existing
}

export async function translateWithChromeBuiltin(
  texts: string[],
  sourceLanguage: string,
  targetLanguage: string
): Promise<string[]> {
  if (texts.length === 0) return []
  const translator = await getOrCreateTranslator(sourceLanguage, targetLanguage)
  const results: string[] = []
  for (const text of texts) {
    const trimmed = text.trim()
    if (!trimmed) {
      results.push(text)
      continue
    }
    const translated = await translator.translate(trimmed)
    results.push(preserveOuterWhitespace(text, translated))
  }
  return results
}
