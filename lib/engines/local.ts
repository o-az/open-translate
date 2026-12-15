import { buildSingleSystemPrompt, preserveOuterWhitespace } from '#lib/prompt.ts'
import type { LocalEngine } from '#lib/types.ts'

export type ProgressReporter = (progress: number, status: string) => void

interface WebLLMChatEngine {
  chat: {
    completions: {
      create: (request: {
        messages: Array<{ role: 'system' | 'user'; content: string }>
        temperature?: number
        max_tokens?: number
      }) => Promise<{
        choices: Array<{ message?: { content?: string | null } }>
      }>
    }
  }
  unload?: () => Promise<void>
}

type TransformersGenerator = (
  messages: Array<{ role: 'system' | 'user'; content: string }>,
  options?: Record<string, unknown>
) => Promise<
  Array<{
    generated_text?: Array<{ role: string; content: string }> | string
  }>
>

interface LoadedRuntime {
  engine: LocalEngine
  modelId: string
  webllm?: WebLLMChatEngine
  transformers?: TransformersGenerator
}

let activeRuntime: LoadedRuntime | null = null
let loadPromise: Promise<LoadedRuntime> | null = null
let inferenceQueue: Promise<unknown> = Promise.resolve()

async function hasWebGPU(): Promise<boolean> {
  try {
    const nav = navigator as Navigator & {
      gpu?: { requestAdapter: () => Promise<unknown> }
    }
    if (!nav.gpu) return false
    const adapter = await nav.gpu.requestAdapter()
    return adapter !== null
  } catch {
    return false
  }
}

async function unloadCurrentRuntime(): Promise<void> {
  if (!activeRuntime) return
  try {
    if (activeRuntime.webllm?.unload) {
      await activeRuntime.webllm.unload()
    }
  } catch {
    // Ignore unload errors
  }
  activeRuntime = null
}

async function loadTransformersRuntime(
  modelId: string,
  onProgress?: ProgressReporter
): Promise<LoadedRuntime> {
  onProgress?.(1, 'Initializing Transformers.js runtime...')
  const transformers = await import('@huggingface/transformers')

  // Use browser Cache API so downloaded model files persist across sessions
  transformers.env.useBrowserCache = true
  transformers.env.allowLocalModels = false
  transformers.env.useWasmCache = false

  // Point ONNX Runtime Web to local extension-bundled WASM/MJS files (required by MV3 CSP)
  const wasmConfig = transformers.env.backends?.onnx?.wasm
  if (wasmConfig) {
    const extensionBase = browser.runtime.getURL('/offscreen.html')
    wasmConfig.wasmPaths = {
      mjs: new URL('/ort/ort-wasm-simd-threaded.asyncify.mjs', extensionBase).href,
      wasm: new URL('/ort/ort-wasm-simd-threaded.asyncify.wasm', extensionBase).href
    }
    wasmConfig.numThreads = 1
    wasmConfig.proxy = false
  }

  const webgpuAvailable = await hasWebGPU()
  const device = webgpuAvailable ? 'webgpu' : 'wasm'
  onProgress?.(5, `Loading ${modelId} (${device.toUpperCase()})...`)

  const fileProgress = new Map<string, { loaded: number; total: number }>()
  let highWaterPct = 5

  const reportMonotonic = (pct: number, status: string) => {
    highWaterPct = Math.max(highWaterPct, Math.min(99, pct))
    onProgress?.(highWaterPct, status)
  }

  const generator = (await transformers.pipeline('text-generation', modelId, {
    dtype: 'q4',
    device,
    progress_callback: (info: {
      status?: string
      file?: string
      progress?: number
      loaded?: number
      total?: number
    }) => {
      if (
        info.file &&
        typeof info.loaded === 'number' &&
        typeof info.total === 'number' &&
        info.total > 0
      ) {
        fileProgress.set(info.file, { loaded: info.loaded, total: info.total })
        let totalLoaded = 0
        let totalSize = 0
        for (const item of fileProgress.values()) {
          totalLoaded += item.loaded
          totalSize += item.total
        }
        const pct = totalSize > 0 ? Math.round((totalLoaded / totalSize) * 100) : highWaterPct
        reportMonotonic(pct, `Downloading ${info.file} (${Math.max(highWaterPct, pct)}%)`)
      } else if (typeof info.progress === 'number') {
        const pct = Math.round(info.progress)
        reportMonotonic(
          pct,
          info.file
            ? `Loading ${info.file} (${Math.max(highWaterPct, pct)}%)`
            : `Loading (${Math.max(highWaterPct, pct)}%)`
        )
      } else if (info.status === 'ready') {
        reportMonotonic(99, 'Initializing model weights...')
      } else if (info.status && info.file) {
        reportMonotonic(highWaterPct, `${info.status}: ${info.file}`)
      }
    }
  })) as unknown as TransformersGenerator

  onProgress?.(100, `Model ready (${device.toUpperCase()})`)
  return {
    engine: 'transformers',
    modelId,
    transformers: generator
  }
}

async function loadWebLLMRuntime(
  modelId: string,
  onProgress?: ProgressReporter
): Promise<LoadedRuntime> {
  const webgpuAvailable = await hasWebGPU()
  if (!webgpuAvailable) {
    throw new Error(
      'WebGPU is not available in this browser. Switch to Transformers.js for WASM fallback.'
    )
  }

  onProgress?.(1, 'Initializing WebLLM (WebGPU)...')
  const webllm = await import('@mlc-ai/web-llm')

  const engine = (await webllm.CreateMLCEngine(modelId, {
    initProgressCallback: report => {
      const pct = Math.min(99, Math.max(1, Math.round(report.progress * 100)))
      onProgress?.(pct, report.text || `Loading model (${pct}%)`)
    }
  })) as unknown as WebLLMChatEngine

  onProgress?.(100, 'WebLLM model ready')
  return {
    engine: 'webllm',
    modelId,
    webllm: engine
  }
}

export async function ensureLocalModelLoaded(
  engine: LocalEngine,
  modelId: string,
  onProgress?: ProgressReporter
): Promise<LoadedRuntime> {
  if (activeRuntime && activeRuntime.engine === engine && activeRuntime.modelId === modelId) {
    onProgress?.(100, 'Model already loaded')
    return activeRuntime
  }

  if (loadPromise) {
    const loaded = await loadPromise
    if (loaded.engine === engine && loaded.modelId === modelId) {
      return loaded
    }
  }

  loadPromise = (async () => {
    await unloadCurrentRuntime()
    const runtime =
      engine === 'webllm'
        ? await loadWebLLMRuntime(modelId, onProgress)
        : await loadTransformersRuntime(modelId, onProgress)
    activeRuntime = runtime
    return runtime
  })()

  try {
    return await loadPromise
  } finally {
    loadPromise = null
  }
}

export async function unloadLocalModel(): Promise<void> {
  await unloadCurrentRuntime()
}

export async function deleteLocalModelCache(engine: LocalEngine, modelId: string): Promise<void> {
  if (activeRuntime && activeRuntime.engine === engine && activeRuntime.modelId === modelId) {
    await unloadCurrentRuntime()
  }

  if (engine === 'webllm') {
    try {
      const webllm = await import('@mlc-ai/web-llm')
      await webllm.deleteModelAllInfoInCache(modelId)
    } catch {
      // Best-effort cleanup
    }
  }

  if (typeof caches !== 'undefined') {
    const cacheNames = await caches.keys()
    for (const cacheName of cacheNames) {
      if (engine === 'transformers' && cacheName.includes('transformers')) {
        const cache = await caches.open(cacheName)
        const keys = await cache.keys()
        const encodedModel = encodeURIComponent(modelId)
        for (const req of keys) {
          if (req.url.includes(modelId) || req.url.includes(encodedModel)) {
            await cache.delete(req)
          }
        }
      }
    }
  }
}

function enqueueInference<T>(task: () => Promise<T>): Promise<T> {
  const next = inferenceQueue.then(task, task)
  inferenceQueue = next.catch(() => {})
  return next
}

async function translateSingleWithRuntime(
  runtime: LoadedRuntime,
  text: string,
  sourceLanguage: string,
  targetLanguage: string
): Promise<string> {
  const trimmed = text.trim()
  if (!trimmed) return text

  const systemPrompt = buildSingleSystemPrompt(sourceLanguage, targetLanguage)
  const messages: Array<{ role: 'system' | 'user'; content: string }> = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: trimmed }
  ]

  if (runtime.engine === 'webllm' && runtime.webllm) {
    const completion = await runtime.webllm.chat.completions.create({
      messages,
      temperature: 0.1,
      max_tokens: Math.max(64, Math.min(512, Math.ceil(trimmed.length * 2.5)))
    })
    const output = completion.choices[0]?.message?.content?.trim()
    return output ? preserveOuterWhitespace(text, output) : text
  }

  if (runtime.engine === 'transformers' && runtime.transformers) {
    const output = await runtime.transformers(messages, {
      max_new_tokens: Math.max(64, Math.min(384, Math.ceil(trimmed.length * 2.2))),
      do_sample: false
    })
    const first = output[0]?.generated_text
    let content = ''
    if (Array.isArray(first)) {
      const lastMsg = first[first.length - 1]
      content = lastMsg?.content?.trim() ?? ''
    } else if (typeof first === 'string') {
      content = first.trim()
    }
    return content ? preserveOuterWhitespace(text, content) : text
  }

  throw new Error('Local model runtime is not initialized.')
}

export function translateWithLocalModel(
  engine: LocalEngine,
  modelId: string,
  texts: string[],
  sourceLanguage: string,
  targetLanguage: string,
  onProgress?: ProgressReporter
): Promise<string[]> {
  return enqueueInference(async () => {
    const runtime = await ensureLocalModelLoaded(engine, modelId, onProgress)
    const results: string[] = []
    for (const text of texts) {
      const translated = await translateSingleWithRuntime(
        runtime,
        text,
        sourceLanguage,
        targetLanguage
      )
      results.push(translated)
    }
    return results
  })
}
