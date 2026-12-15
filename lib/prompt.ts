import { getLanguageName } from '#lib/languages.ts'

export function buildBatchSystemPrompt(sourceLanguage: string, targetLanguage: string): string {
  const targetName = getLanguageName(targetLanguage)
  const sourceHint =
    sourceLanguage && sourceLanguage !== 'und'
      ? `The source language is ${getLanguageName(sourceLanguage)} (${sourceLanguage}).`
      : 'Detect the source language automatically.'

  return [
    `You are a precise web page translator. Translate every string in the provided JSON array into ${targetName} (${targetLanguage}).`,
    sourceHint,
    'Rules:',
    '1. Return ONLY a valid JSON object of the exact shape: {"translations": ["...", "..."]}.',
    '2. The "translations" array MUST have the exact same length and order as the input array.',
    '3. Keep brand names, code snippets, URLs, emails, and placeholders intact.',
    '4. Preserve natural tone and formatting. Do not add commentary or markdown fences.'
  ].join('\n')
}

export function buildSingleSystemPrompt(sourceLanguage: string, targetLanguage: string): string {
  const targetName = getLanguageName(targetLanguage)
  const sourceHint =
    sourceLanguage && sourceLanguage !== 'und' ? ` from ${getLanguageName(sourceLanguage)}` : ''

  return `Translate the user's text${sourceHint} into ${targetName}. Output ONLY the translated text with no quotes, explanations, or extra text.`
}

export function parseBatchTranslationResponse(
  raw: string,
  expectedLength: number
): string[] | null {
  const trimmed = raw.trim()
  const unwrapped = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()

  const candidates = [unwrapped]
  const firstBrace = unwrapped.indexOf('{')
  const lastBrace = unwrapped.lastIndexOf('}')
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidates.push(unwrapped.slice(firstBrace, lastBrace + 1))
  }
  const firstBracket = unwrapped.indexOf('[')
  const lastBracket = unwrapped.lastIndexOf(']')
  if (firstBracket !== -1 && lastBracket > firstBracket) {
    candidates.push(unwrapped.slice(firstBracket, lastBracket + 1))
  }

  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate)
      if (Array.isArray(parsed) && parsed.length === expectedLength) {
        return parsed.map(item => (typeof item === 'string' ? item : String(item)))
      }
      if (
        typeof parsed === 'object' &&
        parsed !== null &&
        'translations' in parsed &&
        Array.isArray((parsed as { translations: unknown }).translations)
      ) {
        const arr = (parsed as { translations: unknown[] }).translations
        if (arr.length === expectedLength) {
          return arr.map(item => (typeof item === 'string' ? item : String(item)))
        }
      }
    } catch {
      // Try next candidate
    }
  }

  return null
}

export function preserveOuterWhitespace(original: string, translated: string): string {
  const leadingMatch = /^\s*/.exec(original)
  const trailingMatch = /\s*$/.exec(original)
  const leading = leadingMatch ? leadingMatch[0] : ''
  const trailing = trailingMatch ? trailingMatch[0] : ''
  return `${leading}${translated.trim()}${trailing}`
}
