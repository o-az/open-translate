import {
  deleteLocalModelCache,
  ensureLocalModelLoaded,
  translateWithLocalModel,
  unloadLocalModel
} from '#lib/engines/local.ts'
import type { LocalEngine, ModelProgressEvent, RuntimeRequest } from '#lib/types.ts'

function broadcastProgress(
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

browser.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  const req = message as RuntimeRequest | undefined
  if (!req || typeof req !== 'object' || !('type' in req)) return false

  if (req.type === 'OFFSCREEN_LOCAL_DOWNLOAD') {
    void (async () => {
      try {
        await ensureLocalModelLoaded(req.engine, req.modelId, (progress, status) => {
          broadcastProgress(req.engine, req.modelId, progress, status)
        })
        broadcastProgress(req.engine, req.modelId, 100, 'Model downloaded and ready', {
          done: true
        })
        sendResponse({ ok: true })
      } catch (err) {
        const errorMsg = err instanceof Error ? err.message : String(err)
        broadcastProgress(req.engine, req.modelId, 0, errorMsg, { error: errorMsg })
        sendResponse({ ok: false, error: errorMsg })
      }
    })()
    return true
  }

  if (req.type === 'OFFSCREEN_LOCAL_TRANSLATE') {
    void (async () => {
      try {
        const translations = await translateWithLocalModel(
          req.engine,
          req.modelId,
          req.texts,
          req.sourceLanguage,
          req.targetLanguage,
          (progress, status) => {
            broadcastProgress(req.engine, req.modelId, progress, status)
          }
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

  if (req.type === 'OFFSCREEN_LOCAL_DELETE') {
    void (async () => {
      try {
        await deleteLocalModelCache(req.engine, req.modelId)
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

  if (req.type === 'OFFSCREEN_LOCAL_UNLOAD') {
    void (async () => {
      try {
        await unloadLocalModel()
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

  return false
})
