import {
  clearTranslationCache,
  getCachedTranslations,
  getTranslationCacheCount,
  makeCacheKey,
  putCachedTranslations
} from '#lib/cache.ts'
import {
  getRemoteModelsCacheKey,
  listRemoteModels,
  testRemoteConnection,
  translateWithRemoteLLM
} from '#lib/engines/remote.ts'
import { normalizeLangCode } from '#lib/languages.ts'
import {
  getCachedRemoteModels,
  getSettings,
  saveCachedRemoteModels,
  updateSettings
} from '#lib/storage.ts'
import type {
  ContentScriptCommand,
  LocalEngine,
  ModelProgressEvent,
  RuntimeRequest,
  Settings,
  StandardResponse
} from '#lib/types.ts'

const OFFSCREEN_PATH = '/offscreen.html'
const MENU_TRANSLATE_ID = 'open-translate-page'
const MENU_TOGGLE_ID = 'open-translate-toggle'

let offscreenCreating: Promise<void> | null = null

function supportsOffscreen(): boolean {
  return (
    typeof chrome !== 'undefined' &&
    typeof chrome.offscreen === 'object' &&
    typeof chrome.offscreen.createDocument === 'function'
  )
}

async function ensureOffscreenDocument(): Promise<void> {
  if (!supportsOffscreen()) return

  const offscreenUrl = chrome.runtime.getURL(OFFSCREEN_PATH)
  const runtimeWithContexts = chrome.runtime as typeof chrome.runtime & {
    getContexts?: (filter: {
      contextTypes: string[]
      documentUrls?: string[]
    }) => Promise<Array<{ documentUrl?: string }>>
  }

  if (typeof runtimeWithContexts.getContexts === 'function') {
    const existing = await runtimeWithContexts.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
      documentUrls: [offscreenUrl]
    })
    if (existing.length > 0) return
  }

  if (offscreenCreating) {
    await offscreenCreating
    return
  }

  offscreenCreating = chrome.offscreen
    .createDocument({
      url: OFFSCREEN_PATH,
      reasons: [chrome.offscreen.Reason.WORKERS],
      justification: 'Run in-browser local LLM translation models (WebGPU / WASM).'
    })
    .catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err)
      if (!msg.includes('Only a single offscreen document')) {
        throw err
      }
    })

  try {
    await offscreenCreating
  } finally {
    offscreenCreating = null
  }
}

function broadcastLocalProgress(
  engine: LocalEngine,
  modelId: string,
  progress: number,
  status: string,
  extra?: { done?: boolean; error?: string }
): void {
  const event: ModelProgressEvent = {
    type: 'LOCAL_MODEL_PROGRESS',
    engine,
    modelId,
    progress,
    status,
    ...extra
  }
  void browser.runtime.sendMessage(event).catch(() => {})
}

async function runLocalDownload(engine: LocalEngine, modelId: string): Promise<void> {
  if (supportsOffscreen()) {
    await ensureOffscreenDocument()
    const res = (await browser.runtime.sendMessage({
      type: 'OFFSCREEN_LOCAL_DOWNLOAD',
      engine,
      modelId
    } satisfies RuntimeRequest)) as StandardResponse
    if (!res?.ok) {
      throw new Error(res?.error || 'Failed to download local model.')
    }
  } else {
    const localEngine = await import('#lib/engines/local.ts')
    await localEngine.ensureLocalModelLoaded(engine, modelId, (progress, status) => {
      broadcastLocalProgress(engine, modelId, progress, status)
    })
    broadcastLocalProgress(engine, modelId, 100, 'Model downloaded and ready', { done: true })
  }

  await updateSettings(current => {
    const set = new Set(current.local.downloadedModels)
    set.add(modelId)
    return {
      ...current,
      local: {
        ...current.local,
        downloadedModels: [...set]
      }
    }
  })
}

async function runLocalDelete(engine: LocalEngine, modelId: string): Promise<void> {
  if (supportsOffscreen()) {
    await ensureOffscreenDocument()
    await browser.runtime.sendMessage({
      type: 'OFFSCREEN_LOCAL_DELETE',
      engine,
      modelId
    } satisfies RuntimeRequest)
  } else {
    const localEngine = await import('#lib/engines/local.ts')
    await localEngine.deleteLocalModelCache(engine, modelId)
  }

  await updateSettings(current => ({
    ...current,
    local: {
      ...current.local,
      downloadedModels: current.local.downloadedModels.filter(id => id !== modelId)
    }
  }))
}

async function runLocalUnload(): Promise<void> {
  if (supportsOffscreen()) {
    await ensureOffscreenDocument()
    await browser.runtime.sendMessage({
      type: 'OFFSCREEN_LOCAL_UNLOAD'
    } satisfies RuntimeRequest)
  } else {
    const localEngine = await import('#lib/engines/local.ts')
    await localEngine.unloadLocalModel()
  }
}

async function runLocalTranslate(
  engine: LocalEngine,
  modelId: string,
  texts: string[],
  sourceLanguage: string,
  targetLanguage: string
): Promise<string[]> {
  if (supportsOffscreen()) {
    await ensureOffscreenDocument()
    const res = (await browser.runtime.sendMessage({
      type: 'OFFSCREEN_LOCAL_TRANSLATE',
      engine,
      modelId,
      texts,
      sourceLanguage,
      targetLanguage
    } satisfies RuntimeRequest)) as StandardResponse<{ translations: string[] }>
    if (!res?.ok) {
      throw new Error(res?.error || 'Local model translation failed.')
    }
    return res.translations
  }

  const localEngine = await import('#lib/engines/local.ts')
  return localEngine.translateWithLocalModel(
    engine,
    modelId,
    texts,
    sourceLanguage,
    targetLanguage,
    (progress, status) => {
      broadcastLocalProgress(engine, modelId, progress, status)
    }
  )
}

function getCacheNamespace(settings: Settings): string {
  if (settings.backend === 'remote') {
    return `remote:${settings.remote.provider}:${settings.remote.model}`
  }
  if (settings.backend === 'local') {
    return `local:${settings.local.engine}:${settings.local.modelId}`
  }
  return 'chrome-builtin'
}

async function handleTranslateBatch(
  texts: string[],
  sourceLanguage: string,
  targetLanguage: string
): Promise<string[]> {
  const settings = await getSettings()
  const namespace = getCacheNamespace(settings)

  const results: string[] = Array.from({ length: texts.length }, () => '')
  const missingIndices: number[] = []
  const missingTexts: string[] = []
  const keys = texts.map(t => makeCacheKey(namespace, targetLanguage, t))

  if (settings.persistentCache) {
    const cached = await getCachedTranslations(keys)
    for (let i = 0; i < texts.length; i++) {
      const key = keys[i] ?? ''
      const hit = cached.get(key)
      if (hit !== undefined) {
        results[i] = hit
      } else {
        missingIndices.push(i)
        missingTexts.push(texts[i] ?? '')
      }
    }
  } else {
    for (let i = 0; i < texts.length; i++) {
      missingIndices.push(i)
      missingTexts.push(texts[i] ?? '')
    }
  }

  if (missingTexts.length === 0) {
    return results
  }

  let translatedMissing: string[]
  if (settings.backend === 'remote') {
    translatedMissing = await translateWithRemoteLLM(
      settings,
      missingTexts,
      sourceLanguage,
      targetLanguage
    )
  } else if (settings.backend === 'local') {
    translatedMissing = await runLocalTranslate(
      settings.local.engine,
      settings.local.modelId,
      missingTexts,
      sourceLanguage,
      targetLanguage
    )
  } else {
    throw new Error('Chrome built-in translation runs directly inside the page.')
  }

  const toStore: Array<{ key: string; value: string }> = []
  for (let i = 0; i < missingIndices.length; i++) {
    const originalIndex = missingIndices[i]
    if (originalIndex === undefined) continue
    const translated = translatedMissing[i] ?? texts[originalIndex] ?? ''
    results[originalIndex] = translated
    const key = keys[originalIndex]
    if (settings.persistentCache && key) {
      toStore.push({ key, value: translated })
    }
  }

  if (toStore.length > 0) {
    void putCachedTranslations(toStore)
  }

  return results
}

function isInjectableUrl(url: string | undefined): boolean {
  if (!url) return false
  return url.startsWith('http://') || url.startsWith('https://')
}

async function ensureContentScriptInjected(tabId: number): Promise<boolean> {
  try {
    await browser.tabs.sendMessage(tabId, { type: 'GET_PAGE_STATE' } satisfies ContentScriptCommand)
    return true
  } catch {
    // Content script isn't running in this tab yet — inject it programmatically if allowed
  }

  try {
    const tab = await browser.tabs.get(tabId)
    if (!isInjectableUrl(tab.url)) return false
    if (!browser.scripting?.executeScript) return false

    await browser.scripting.executeScript({
      target: { tabId },
      files: ['/content-scripts/content.js']
    })
    return true
  } catch {
    return false
  }
}

async function sendCommandToTab(tabId: number, command: ContentScriptCommand): Promise<void> {
  const ready = await ensureContentScriptInjected(tabId)
  if (!ready) return
  try {
    await browser.tabs.sendMessage(tabId, command)
  } catch {
    // Tab might be a restricted page
  }
}

export default defineBackground({
  type: 'module',
  main() {
    const setupMenus = () => {
      void browser.contextMenus?.removeAll().then(() => {
        browser.contextMenus?.create({
          id: MENU_TRANSLATE_ID,
          title: 'Translate this page with OpenTranslate',
          contexts: ['page', 'selection']
        })
        browser.contextMenus?.create({
          id: MENU_TOGGLE_ID,
          title: 'Toggle Original / Translated text',
          contexts: ['page', 'selection']
        })
      })
    }

    browser.runtime.onInstalled.addListener(setupMenus)
    browser.runtime.onStartup.addListener(setupMenus)

    browser.contextMenus?.onClicked.addListener((info, tab) => {
      if (!tab?.id) return
      if (info.menuItemId === MENU_TRANSLATE_ID) {
        void sendCommandToTab(tab.id, { type: 'START_TRANSLATION' })
      } else if (info.menuItemId === MENU_TOGGLE_ID) {
        void sendCommandToTab(tab.id, { type: 'TOGGLE_ORIGINAL' })
      }
    })

    browser.commands?.onCommand.addListener(command => {
      if (command !== 'toggle-translate') return
      void browser.tabs.query({ active: true, currentWindow: true }).then(([activeTab]) => {
        if (activeTab?.id) {
          void sendCommandToTab(activeTab.id, { type: 'TOGGLE_ORIGINAL' })
        }
      })
    })

    browser.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
      const req = message as RuntimeRequest | undefined
      if (!req || typeof req !== 'object' || !('type' in req)) return false

      if (req.type.startsWith('OFFSCREEN_')) {
        return false
      }

      if (req.type === 'ENSURE_TAB_READY') {
        void (async () => {
          const ready = await ensureContentScriptInjected(req.tabId)
          sendResponse({ ok: ready })
        })()
        return true
      }

      if (req.type === 'DETECT_TAB_LANGUAGE') {
        void (async () => {
          try {
            const tabId = sender.tab?.id
            const rawLang =
              tabId !== undefined && typeof browser.tabs.detectLanguage === 'function'
                ? await browser.tabs.detectLanguage(tabId)
                : 'und'
            sendResponse({ ok: true, language: normalizeLangCode(rawLang) })
          } catch {
            sendResponse({ ok: true, language: 'und' })
          }
        })()
        return true
      }

      if (req.type === 'TRANSLATE_BATCH') {
        void (async () => {
          try {
            const translations = await handleTranslateBatch(
              req.texts,
              req.sourceLanguage,
              req.targetLanguage
            )
            sendResponse({ ok: true, translations })
          } catch (err) {
            sendResponse({
              ok: false,
              error: err instanceof Error ? err.message : String(err)
            })
          }
        })()
        return true
      }

      if (req.type === 'TEST_REMOTE_CONNECTION') {
        void (async () => {
          try {
            const settings = await getSettings()
            const sample = await testRemoteConnection(settings)
            sendResponse({ ok: true, sample })
          } catch (err) {
            sendResponse({
              ok: false,
              error: err instanceof Error ? err.message : String(err)
            })
          }
        })()
        return true
      }

      if (req.type === 'LIST_REMOTE_MODELS') {
        void (async () => {
          try {
            const settings = await getSettings()
            const cacheKey = getRemoteModelsCacheKey(settings)
            if (!req.force) {
              const cached = await getCachedRemoteModels(cacheKey)
              if (cached) {
                sendResponse({ ok: true, models: cached.models, cached: true })
                return
              }
            }
            const models = await listRemoteModels(settings)
            if (models.length > 0) {
              await saveCachedRemoteModels(cacheKey, models)
            }
            sendResponse({ ok: true, models, cached: false })
          } catch (err) {
            sendResponse({
              ok: false,
              error: err instanceof Error ? err.message : String(err)
            })
          }
        })()
        return true
      }

      if (req.type === 'LOCAL_DOWNLOAD_MODEL') {
        void (async () => {
          try {
            await runLocalDownload(req.engine, req.modelId)
            sendResponse({ ok: true })
          } catch (err) {
            sendResponse({
              ok: false,
              error: err instanceof Error ? err.message : String(err)
            })
          }
        })()
        return true
      }

      if (req.type === 'LOCAL_DELETE_MODEL') {
        void (async () => {
          try {
            await runLocalDelete(req.engine, req.modelId)
            sendResponse({ ok: true })
          } catch (err) {
            sendResponse({
              ok: false,
              error: err instanceof Error ? err.message : String(err)
            })
          }
        })()
        return true
      }

      if (req.type === 'LOCAL_UNLOAD_MODEL') {
        void (async () => {
          try {
            await runLocalUnload()
            sendResponse({ ok: true })
          } catch (err) {
            sendResponse({
              ok: false,
              error: err instanceof Error ? err.message : String(err)
            })
          }
        })()
        return true
      }

      if (req.type === 'CACHE_STATS') {
        void (async () => {
          const count = await getTranslationCacheCount()
          sendResponse({ ok: true, count })
        })()
        return true
      }

      if (req.type === 'CACHE_CLEAR') {
        void (async () => {
          await clearTranslationCache()
          sendResponse({ ok: true })
        })()
        return true
      }

      return false
    })
  }
})
