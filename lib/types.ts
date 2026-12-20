import { z } from 'zod'

import { getBrowserDefaultLanguage } from '#lib/languages.ts'

export const backendTypeSchema = z.enum(['remote', 'local', 'chrome-builtin'])
export type BackendType = z.infer<typeof backendTypeSchema>

export const remoteProviderSchema = z.enum(['openai', 'openrouter', 'custom'])
export type RemoteProvider = z.infer<typeof remoteProviderSchema>

export const localEngineSchema = z.enum(['transformers', 'webllm'])
export type LocalEngine = z.infer<typeof localEngineSchema>

export const settingsSchema = z.object({
  backend: backendTypeSchema,
  targetLanguage: z.string().min(2),
  autoDetectPrompt: z.boolean(),
  persistentCache: z.boolean(),
  neverTranslateLanguages: z.array(z.string()),
  remote: z.object({
    provider: remoteProviderSchema,
    apiKey: z.string(),
    customBaseUrl: z.string(),
    model: z.string()
  }),
  local: z.object({
    engine: localEngineSchema,
    modelId: z.string(),
    downloadedModels: z.array(z.string())
  })
})

export type Settings = z.infer<typeof settingsSchema>

export interface RemoteProviderPreset {
  id: RemoteProvider
  label: string
  baseUrl: string
  defaultModel: string
  suggestedModels: readonly string[]
  requiresKey: boolean
  placeholderKey: string
}

export interface RemoteModelOption {
  id: string
  name?: string
  promptPerMillion?: number
  completionPerMillion?: number
}

export const REMOTE_PROVIDER_PRESETS: Record<RemoteProvider, RemoteProviderPreset> = {
  openai: {
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-6-luna',
    suggestedModels: ['gpt-6-luna', 'gpt-5.4-nano', 'gpt-5.4-mini'],
    requiresKey: true,
    placeholderKey: 'sk-...'
  },
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'google/gemini-3.5-flash-lite',
    suggestedModels: [
      'google/gemini-3.5-flash-lite',
      'openai/gpt-6-luna',
      'anthropic/claude-haiku-5.5',
      'qwen/qwen3.8-flash',
      'deepseek/deepseek-v4.1-flash'
    ],
    requiresKey: true,
    placeholderKey: 'sk-or-v1-...'
  },
  custom: {
    id: 'custom',
    label: 'Custom (OpenAI-compatible)',
    baseUrl: 'http://localhost:11434/v1',
    defaultModel: 'qwen3:4b',
    suggestedModels: ['qwen3:4b', 'gemma3:4b', 'llama3.2:3b'],
    requiresKey: false,
    placeholderKey: 'Optional API key'
  }
}

export interface LocalModelSpec {
  id: string
  engine: LocalEngine
  name: string
  sizeLabel: string
  description: string
  runtimeNote: string
}

export const LOCAL_MODELS: readonly LocalModelSpec[] = [
  {
    id: 'onnx-community/Qwen2.5-0.5B-Instruct',
    engine: 'transformers',
    name: 'Qwen2.5 0.5B Instruct',
    sizeLabel: '~350 MB',
    description: 'Very small multilingual LLM (29+ languages). Fast download and quick inference.',
    runtimeNote: 'WebGPU + WASM fallback (Chrome & Firefox)'
  },
  {
    id: 'onnx-community/Qwen2.5-1.5B-Instruct',
    engine: 'transformers',
    name: 'Qwen2.5 1.5B Instruct',
    sizeLabel: '~950 MB',
    description: 'Higher translation accuracy across 29+ languages while still compact.',
    runtimeNote: 'WebGPU + WASM fallback (Chrome & Firefox)'
  },
  {
    id: 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC',
    engine: 'webllm',
    name: 'Qwen2.5 0.5B (WebLLM)',
    sizeLabel: '~400 MB',
    description: 'Ultra-fast WebGPU-accelerated tiny multilingual LLM.',
    runtimeNote: 'Requires WebGPU'
  },
  {
    id: 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC',
    engine: 'webllm',
    name: 'Qwen2.5 1.5B (WebLLM)',
    sizeLabel: '~1.0 GB',
    description: 'Great balance of speed and translation fluency on WebGPU.',
    runtimeNote: 'Requires WebGPU'
  },
  {
    id: 'Llama-3.2-1B-Instruct-q4f16_1-MLC',
    engine: 'webllm',
    name: 'Llama 3.2 1B (WebLLM)',
    sizeLabel: '~750 MB',
    description: 'Compact Meta Llama 3.2 model optimized for WebGPU.',
    runtimeNote: 'Requires WebGPU'
  }
]

export function getDefaultSettings(): Settings {
  return {
    backend: 'remote',
    targetLanguage: getBrowserDefaultLanguage(),
    autoDetectPrompt: true,
    persistentCache: true,
    neverTranslateLanguages: [],
    remote: {
      provider: 'openai',
      apiKey: '',
      customBaseUrl: 'http://localhost:11434/v1',
      model: 'gpt-6-luna'
    },
    local: {
      engine: 'transformers',
      modelId: 'onnx-community/Qwen2.5-0.5B-Instruct',
      downloadedModels: []
    }
  }
}

export interface ModelProgressEvent {
  type: 'LOCAL_MODEL_PROGRESS'
  engine: LocalEngine
  modelId: string
  progress: number
  status: string
  done?: boolean
  error?: string
}

export interface PageTranslationState {
  status: 'idle' | 'translating' | 'translated' | 'original' | 'error'
  detectedLanguage: string
  targetLanguage: string
  translatedCount: number
  totalCount: number
  engineKey?: string
  error?: string
}

export function getEngineKey(settings: Settings): string {
  if (settings.backend === 'remote') {
    return `remote:${settings.remote.provider}:${settings.remote.model}`
  }
  if (settings.backend === 'local') {
    return `local:${settings.local.engine}:${settings.local.modelId}`
  }
  return 'chrome-builtin'
}

export type RuntimeRequest =
  | { type: 'DETECT_TAB_LANGUAGE' }
  | { type: 'ENSURE_TAB_READY'; tabId: number }
  | {
      type: 'TRANSLATE_BATCH'
      texts: string[]
      sourceLanguage: string
      targetLanguage: string
    }
  | { type: 'TEST_REMOTE_CONNECTION' }
  | { type: 'LIST_REMOTE_MODELS'; force?: boolean }
  | { type: 'LOCAL_DOWNLOAD_MODEL'; engine: LocalEngine; modelId: string }
  | { type: 'LOCAL_DELETE_MODEL'; engine: LocalEngine; modelId: string }
  | { type: 'LOCAL_UNLOAD_MODEL' }
  | { type: 'CACHE_STATS' }
  | { type: 'CACHE_CLEAR' }
  | {
      type: 'OFFSCREEN_LOCAL_DOWNLOAD'
      engine: LocalEngine
      modelId: string
    }
  | {
      type: 'OFFSCREEN_LOCAL_TRANSLATE'
      engine: LocalEngine
      modelId: string
      texts: string[]
      sourceLanguage: string
      targetLanguage: string
    }
  | {
      type: 'OFFSCREEN_LOCAL_DELETE'
      engine: LocalEngine
      modelId: string
    }
  | { type: 'OFFSCREEN_LOCAL_UNLOAD' }

export type ContentScriptCommand =
  | { type: 'GET_PAGE_STATE' }
  | { type: 'START_TRANSLATION'; targetLanguage?: string; sourceLanguage?: string; force?: boolean }
  | { type: 'TOGGLE_ORIGINAL' }
  | { type: 'STOP_TRANSLATION' }
  | { type: 'RETRANSLATE_PAGE'; targetLanguage?: string; sourceLanguage?: string }
  | { type: 'SET_SOURCE_LANGUAGE'; sourceLanguage: string }

export interface TranslateBatchResponse {
  ok: true
  translations: string[]
}

export interface ErrorResponse {
  ok: false
  error: string
}

export type StandardResponse<T = Record<string, never>> = ({ ok: true } & T) | ErrorResponse
