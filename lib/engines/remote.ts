import {
  buildBatchSystemPrompt,
  buildSingleSystemPrompt,
  parseBatchTranslationResponse,
  preserveOuterWhitespace
} from '#lib/prompt.ts'
import { REMOTE_PROVIDER_PRESETS } from '#lib/types.ts'
import type { RemoteModelOption, Settings } from '#lib/types.ts'

interface ChatCompletionResponse {
  choices?: Array<{
    message?: {
      content?: string | null
    }
  }>
  error?: {
    message?: string
  }
}

interface RawRemoteModel {
  id?: unknown
  name?: unknown
  created?: unknown
  pricing?: {
    prompt?: unknown
    completion?: unknown
  }
  architecture?: {
    output_modalities?: unknown
  }
}

interface RemoteModelsResponse {
  data?: RawRemoteModel[]
  models?: Array<{ name?: unknown; model?: unknown }>
  error?: {
    message?: string
  }
}

const OPENAI_EXCLUDED_MODEL_RE =
  /(?:whisper|tts|dall-e|embedding|moderation|babbage|davinci|sora|realtime|transcribe|image|audio|search-preview)/i

export function getRemoteModelsCacheKey(settings: Settings): string {
  const { provider, customBaseUrl } = settings.remote
  if (provider === 'custom') {
    const normalized = customBaseUrl
      .trim()
      .replace(/\/chat\/completions\/?$/, '')
      .replace(/\/+$/, '')
    return `custom:${normalized}`
  }
  return provider
}

function resolveRemoteBase(
  settings: Settings,
  requireKey: boolean
): {
  baseUrl: string
  chatEndpoint: string
  apiKey: string
  model: string
  extraHeaders: Record<string, string>
} {
  const { provider, apiKey, customBaseUrl, model } = settings.remote
  const preset = REMOTE_PROVIDER_PRESETS[provider]
  const rawBase = provider === 'custom' ? customBaseUrl.trim() : preset.baseUrl
  if (!rawBase) {
    throw new Error('Custom endpoint URL is required.')
  }

  const normalizedRaw = rawBase.replace(/\/+$/, '')
  const baseUrl = normalizedRaw.endsWith('/chat/completions')
    ? normalizedRaw.slice(0, -'/chat/completions'.length)
    : normalizedRaw
  const chatEndpoint = `${baseUrl}/chat/completions`

  const trimmedKey = apiKey.trim()
  if (requireKey && preset.requiresKey && !trimmedKey) {
    throw new Error(`${preset.label} API key is required. Add it in OpenTranslate Settings.`)
  }

  const resolvedModel = model.trim() || preset.defaultModel
  const extraHeaders: Record<string, string> = {}
  if (provider === 'openrouter') {
    extraHeaders['HTTP-Referer'] = 'https://github.com/o-az/open-translate'
    extraHeaders['X-Title'] = 'OpenTranslate'
  }

  return {
    baseUrl,
    chatEndpoint,
    apiKey: trimmedKey,
    model: resolvedModel,
    extraHeaders
  }
}

function parsePerMillion(raw: unknown): number | undefined {
  if (typeof raw !== 'string' && typeof raw !== 'number') return undefined
  const num = Number(raw)
  if (!Number.isFinite(num) || num < 0) return undefined
  return Math.round(num * 1_000_000 * 100) / 100
}

export async function listRemoteModels(settings: Settings): Promise<RemoteModelOption[]> {
  const { provider } = settings.remote
  const requireKey = provider === 'openai'
  const { baseUrl, apiKey, extraHeaders } = resolveRemoteBase(settings, requireKey)

  const headers: Record<string, string> = { ...extraHeaders }
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`
  }

  const response = await fetch(`${baseUrl}/models`, {
    method: 'GET',
    headers
  })

  if (!response.ok) {
    let detail = `${response.status} ${response.statusText}`
    try {
      const errJson = (await response.json()) as RemoteModelsResponse
      if (errJson.error?.message) {
        detail = errJson.error.message
      }
    } catch {
      const errText = await response.text().catch(() => '')
      if (errText) detail = errText.slice(0, 200)
    }
    throw new Error(`Failed to fetch models: ${detail}`)
  }

  const payload = (await response.json()) as RemoteModelsResponse
  const suggestedOrder = new Map(
    REMOTE_PROVIDER_PRESETS[provider].suggestedModels.map((id, idx) => [id, idx])
  )

  const items: Array<RemoteModelOption & { created: number }> = []
  const seen = new Set<string>()

  if (Array.isArray(payload.data)) {
    for (const entry of payload.data) {
      if (typeof entry.id !== 'string' || !entry.id.trim()) continue
      const id = entry.id.trim()
      if (seen.has(id)) continue

      if (provider === 'openrouter') {
        if (id.endsWith(':batch')) continue
        const outMods = entry.architecture?.output_modalities
        if (Array.isArray(outMods) && outMods.length > 0 && !outMods.includes('text')) {
          continue
        }
      } else if (provider === 'openai' && OPENAI_EXCLUDED_MODEL_RE.test(id)) {
        continue
      }

      seen.add(id)
      const option: RemoteModelOption & { created: number } = {
        id,
        created: typeof entry.created === 'number' ? entry.created : 0
      }
      if (typeof entry.name === 'string' && entry.name.trim()) {
        option.name = entry.name.trim()
      }
      const promptPerMillion = parsePerMillion(entry.pricing?.prompt)
      const completionPerMillion = parsePerMillion(entry.pricing?.completion)
      if (promptPerMillion !== undefined && completionPerMillion !== undefined) {
        option.promptPerMillion = promptPerMillion
        option.completionPerMillion = completionPerMillion
      }
      items.push(option)
    }
  } else if (Array.isArray(payload.models)) {
    for (const entry of payload.models) {
      const rawId = typeof entry.model === 'string' ? entry.model : entry.name
      if (typeof rawId !== 'string' || !rawId.trim()) continue
      const id = rawId.trim()
      if (seen.has(id)) continue
      seen.add(id)
      items.push({ id, created: 0 })
    }
  }

  items.sort((a, b) => {
    const aSuggested = suggestedOrder.get(a.id)
    const bSuggested = suggestedOrder.get(b.id)
    if (aSuggested !== undefined && bSuggested !== undefined) return aSuggested - bSuggested
    if (aSuggested !== undefined) return -1
    if (bSuggested !== undefined) return 1
    if (a.created !== b.created) return b.created - a.created
    return a.id.localeCompare(b.id)
  })

  return items.map(({ created: _created, ...option }) => option)
}

async function callChatCompletion(
  settings: Settings,
  messages: Array<{ role: 'system' | 'user'; content: string }>,
  preferJsonObject: boolean
): Promise<string> {
  const { chatEndpoint: endpoint, apiKey, model, extraHeaders } = resolveRemoteBase(settings, true)

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...extraHeaders
  }
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`
  }

  const body: Record<string, unknown> = {
    model,
    temperature: 0.1,
    messages
  }

  if (preferJsonObject && settings.remote.provider !== 'custom') {
    body.response_format = { type: 'json_object' }
  }

  const response = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(body)
  })

  if (!response.ok) {
    let detail = `${response.status} ${response.statusText}`
    try {
      const errJson = (await response.json()) as ChatCompletionResponse
      if (errJson.error?.message) {
        detail = errJson.error.message
      }
    } catch {
      const errText = await response.text().catch(() => '')
      if (errText) detail = errText.slice(0, 240)
    }
    throw new Error(`Translation API error: ${detail}`)
  }

  const data = (await response.json()) as ChatCompletionResponse
  const content = data.choices?.[0]?.message?.content
  if (typeof content !== 'string' || !content.trim()) {
    throw new Error('Translation API returned an empty response.')
  }

  return content
}

export async function translateWithRemoteLLM(
  settings: Settings,
  texts: string[],
  sourceLanguage: string,
  targetLanguage: string
): Promise<string[]> {
  if (texts.length === 0) return []

  if (texts.length === 1) {
    const first = texts[0] ?? ''
    const output = await callChatCompletion(
      settings,
      [
        { role: 'system', content: buildSingleSystemPrompt(sourceLanguage, targetLanguage) },
        { role: 'user', content: first }
      ],
      false
    )
    return [preserveOuterWhitespace(first, output)]
  }

  const cleanedInputs = texts.map(t => t.trim())
  const raw = await callChatCompletion(
    settings,
    [
      { role: 'system', content: buildBatchSystemPrompt(sourceLanguage, targetLanguage) },
      { role: 'user', content: JSON.stringify(cleanedInputs) }
    ],
    true
  )

  const parsed = parseBatchTranslationResponse(raw, texts.length)
  if (parsed) {
    return parsed.map((translated, idx) => preserveOuterWhitespace(texts[idx] ?? '', translated))
  }

  // Fallback: translate individually if the model broke JSON alignment
  const results: string[] = []
  for (const text of texts) {
    const output = await callChatCompletion(
      settings,
      [
        { role: 'system', content: buildSingleSystemPrompt(sourceLanguage, targetLanguage) },
        { role: 'user', content: text.trim() }
      ],
      false
    )
    results.push(preserveOuterWhitespace(text, output))
  }
  return results
}

export async function testRemoteConnection(settings: Settings): Promise<string> {
  const [translated] = await translateWithRemoteLLM(settings, ['Hello world'], 'en', 'es')
  return translated ?? ''
}
