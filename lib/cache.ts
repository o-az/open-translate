const DB_NAME = 'open-translate-cache'
const STORE_NAME = 'translations'
const DB_VERSION = 1

interface CacheEntry {
  key: string
  value: string
  updatedAt: number
}

let dbPromise: Promise<IDBDatabase> | null = null

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise

  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'key' })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB'))
  })

  return dbPromise
}

export function hashText(text: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(36)
}

export function makeCacheKey(namespace: string, targetLanguage: string, text: string): string {
  return `${namespace}|${targetLanguage}|${text.length}|${hashText(text)}`
}

export async function getCachedTranslations(keys: string[]): Promise<Map<string, string>> {
  const result = new Map<string, string>()
  if (keys.length === 0 || typeof indexedDB === 'undefined') return result

  try {
    const db = await openDb()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly')
      const store = tx.objectStore(STORE_NAME)

      for (const key of keys) {
        const req = store.get(key)
        req.onsuccess = () => {
          const entry = req.result as CacheEntry | undefined
          if (entry && typeof entry.value === 'string') {
            result.set(key, entry.value)
          }
        }
      }

      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB read failed'))
    })
  } catch {
    // Gracefully degrade if IndexedDB is unavailable
  }

  return result
}

export async function putCachedTranslations(
  entries: Array<{ key: string; value: string }>
): Promise<void> {
  if (entries.length === 0 || typeof indexedDB === 'undefined') return

  try {
    const db = await openDb()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      const store = tx.objectStore(STORE_NAME)
      const now = Date.now()

      for (const { key, value } of entries) {
        const item: CacheEntry = { key, value, updatedAt: now }
        store.put(item)
      }

      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB write failed'))
    })
  } catch {
    // Ignore cache write failures
  }
}

export async function clearTranslationCache(): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  try {
    const db = await openDb()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      tx.objectStore(STORE_NAME).clear()
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB clear failed'))
    })
  } catch {
    // Ignore
  }
}

export async function getTranslationCacheCount(): Promise<number> {
  if (typeof indexedDB === 'undefined') return 0
  try {
    const db = await openDb()
    return await new Promise<number>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly')
      const req = tx.objectStore(STORE_NAME).count()
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error ?? new Error('IndexedDB count failed'))
    })
  } catch {
    return 0
  }
}
