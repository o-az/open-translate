import { getDefaultSettings, settingsSchema } from '#lib/types.ts'
import type { RemoteModelOption, Settings } from '#lib/types.ts'

const STORAGE_KEY = 'open_translate_settings_v1'
const REMOTE_MODELS_CACHE_KEY = 'open_translate_remote_models_v1'

interface RemoteModelsCacheEntry {
  models: RemoteModelOption[]
  fetchedAt: number
}

type RemoteModelsCacheMap = Record<string, RemoteModelsCacheEntry>

export async function getSettings(): Promise<Settings> {
  const defaults = getDefaultSettings()
  const raw = await browser.storage.local.get(STORAGE_KEY)
  const stored = raw[STORAGE_KEY]
  if (!stored || typeof stored !== 'object') {
    return defaults
  }

  const storedObj = stored as Record<string, unknown>
  const merged = {
    ...defaults,
    ...storedObj,
    remote: {
      ...defaults.remote,
      ...(typeof storedObj.remote === 'object' && storedObj.remote !== null ? storedObj.remote : {})
    },
    local: {
      ...defaults.local,
      ...(typeof storedObj.local === 'object' && storedObj.local !== null ? storedObj.local : {})
    }
  }

  const parsed = settingsSchema.safeParse(merged)
  return parsed.success ? parsed.data : defaults
}

export async function saveSettings(next: Settings): Promise<Settings> {
  const parsed = settingsSchema.parse(next)
  await browser.storage.local.set({ [STORAGE_KEY]: parsed })
  return parsed
}

export async function updateSettings(updater: (current: Settings) => Settings): Promise<Settings> {
  const current = await getSettings()
  const next = updater(current)
  return saveSettings(next)
}

export function watchSettings(listener: (settings: Settings) => void): () => void {
  const onChanged = (changes: Record<string, { newValue?: unknown }>, areaName: string) => {
    if (areaName !== 'local' || !(STORAGE_KEY in changes)) return
    void getSettings().then(listener)
  }

  browser.storage.onChanged.addListener(onChanged)
  return () => {
    browser.storage.onChanged.removeListener(onChanged)
  }
}

export async function getCachedRemoteModels(
  cacheKey: string
): Promise<RemoteModelsCacheEntry | null> {
  const raw = await browser.storage.local.get(REMOTE_MODELS_CACHE_KEY)
  const map = raw[REMOTE_MODELS_CACHE_KEY] as RemoteModelsCacheMap | undefined
  const entry = map?.[cacheKey]
  if (!entry || !Array.isArray(entry.models) || entry.models.length === 0) {
    return null
  }
  return entry
}

export async function saveCachedRemoteModels(
  cacheKey: string,
  models: RemoteModelOption[]
): Promise<void> {
  const raw = await browser.storage.local.get(REMOTE_MODELS_CACHE_KEY)
  const existing = (raw[REMOTE_MODELS_CACHE_KEY] as RemoteModelsCacheMap | undefined) ?? {}
  await browser.storage.local.set({
    [REMOTE_MODELS_CACHE_KEY]: {
      ...existing,
      [cacheKey]: {
        models,
        fetchedAt: Date.now()
      }
    }
  })
}
