import {
  buildBatchSystemPrompt,
  buildSingleSystemPrompt,
  parseBatchTranslationResponse,
  preserveOuterWhitespace
} from '#lib/prompt.ts'
import { REMOTE_PROVIDER_PRESETS } from '#lib/types.ts'
import type { Settings } from '#lib/types.ts'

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

function resolveRemoteConfig(settings: Settings): {
  endpoint: string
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

  const normalizedBase = rawBase.replace(/\/+$/, '')
  const endpoint = normalizedBase.endsWith('/chat/completions')
    ? normalizedBase
    : `${normalizedBase}/chat/completions`

  const trimmedKey = apiKey.trim()
  if (preset.requiresKey && !trimmedKey) {
    throw new Error(`${preset.label} API key is required. Add it in OpenTranslate Settings.`)
  }

  const resolvedModel = model.trim() || preset.defaultModel
  const extraHeaders: Record<string, string> = {}
  if (provider === 'openrouter') {
    extraHeaders['HTTP-Referer'] = 'https://github.com/o-az/open-translate'
    extraHeaders['X-Title'] = 'OpenTranslate'
  }

  return {
    endpoint,
    apiKey: trimmedKey,
    model: resolvedModel,
    extraHeaders
  }
}

async function callChatCompletion(
  settings: Settings,
  messages: Array<{ role: 'system' | 'user'; content: string }>,
  preferJsonObject: boolean
): Promise<string> {
  const { endpoint, apiKey, model, extraHeaders } = resolveRemoteConfig(settings)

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
