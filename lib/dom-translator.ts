import { translateWithChromeBuiltin } from '#lib/engines/chrome-builtin.ts'
import { getSettings } from '#lib/storage.ts'
import { getEngineKey } from '#lib/types.ts'
import type { PageTranslationState, RuntimeRequest, StandardResponse } from '#lib/types.ts'

const SKIP_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'NOSCRIPT',
  'CODE',
  'PRE',
  'KBD',
  'SAMP',
  'VAR',
  'SVG',
  'MATH',
  'CANVAS',
  'IFRAME',
  'TEXTAREA',
  'INPUT',
  'SELECT',
  'OPTION',
  'TEMPLATE',
  'AUDIO',
  'VIDEO'
])

export const FLOATING_BAR_HOST_ID = 'open-translate-floating-host'

interface NodeRecord {
  node: Text
  parent: Element
  original: string
  translated?: string
  status: 'pending' | 'queued' | 'translating' | 'done'
}

function shouldSkipElement(el: Element | null): boolean {
  let current: Element | null = el
  while (current) {
    if (current.id === FLOATING_BAR_HOST_ID) return true
    if (SKIP_TAGS.has(current.tagName)) return true
    if (current.getAttribute('translate') === 'no') return true
    if (current.classList.contains('notranslate')) return true
    if (current.getAttribute('contenteditable') === 'true') return true
    current = current.parentElement
  }
  return false
}

function isMeaningfulText(raw: string): boolean {
  const trimmed = raw.trim()
  if (trimmed.length < 2) return false
  // Skip strings that have no letters at all (pure numbers, punctuation, symbols, URLs)
  if (!/\p{L}/u.test(trimmed)) return false
  if (/^https?:\/\/\S+$/i.test(trimmed)) return false
  return true
}

export class PageTranslator {
  private readonly records = new Map<Text, NodeRecord>()
  private readonly parentToRecords = new Map<Element, Set<NodeRecord>>()
  private readonly tabCache = new Map<string, string>()
  private readonly pendingQueue: NodeRecord[] = []
  private readonly onStateChange: (state: PageTranslationState) => void

  private intersectionObserver: IntersectionObserver | null = null
  private mutationObserver: MutationObserver | null = null
  private flushTimer: number | null = null
  private inFlightCount = 0
  private runId = 0
  private originalTitle: string | null = null
  private translatedTitle: string | null = null
  private isMutatingDom = false

  private state: PageTranslationState = {
    status: 'idle',
    detectedLanguage: 'und',
    targetLanguage: 'en',
    translatedCount: 0,
    totalCount: 0
  }

  constructor(onStateChange: (state: PageTranslationState) => void) {
    this.onStateChange = onStateChange
  }

  public getState(): PageTranslationState {
    return { ...this.state }
  }

  public setDetectedLanguage(lang: string, targetLanguage: string): void {
    this.state = {
      ...this.state,
      detectedLanguage: lang,
      targetLanguage
    }
    this.emitState()
  }

  public setSourceLanguage(lang: string): void {
    this.state = {
      ...this.state,
      detectedLanguage: lang
    }
    this.emitState()
  }

  public async start(targetLanguage: string, options?: { force?: boolean }): Promise<void> {
    const settings = await getSettings()
    const nextEngineKey = getEngineKey(settings)
    const force = options?.force === true

    const isSameConfig =
      this.state.targetLanguage === targetLanguage && this.state.engineKey === nextEngineKey

    if (!force && this.state.status === 'original' && isSameConfig && this.records.size > 0) {
      this.showTranslated()
      return
    }

    const needsReset = this.records.size > 0 && (force || !isSameConfig)

    if (needsReset) {
      this.restoreAllToOriginal()
      this.disconnectObservers()
      this.records.clear()
      this.parentToRecords.clear()
      this.pendingQueue.length = 0
      this.translatedTitle = null
    }

    this.runId += 1
    const currentRun = this.runId

    this.state = {
      ...this.state,
      status: 'translating',
      targetLanguage,
      engineKey: nextEngineKey,
      error: undefined
    }
    this.emitState()

    this.setupObservers()
    if (document.body) {
      this.collectTextNodes(document.body)
    }

    this.recountState()
    this.translatePageTitle(currentRun, targetLanguage)
    this.scheduleFlush()

    // If page had zero translatable nodes, mark translated immediately
    if (this.records.size === 0) {
      this.state = { ...this.state, status: 'translated' }
      this.emitState()
    }
  }

  public showOriginal(): void {
    this.runId += 1
    this.pendingQueue.length = 0
    this.disconnectObservers()
    this.restoreAllToOriginal()
    this.state = {
      ...this.state,
      status: 'original',
      error: undefined
    }
    this.emitState()
  }

  public showTranslated(): void {
    if (this.records.size === 0) {
      void this.start(this.state.targetLanguage)
      return
    }

    this.runId += 1
    this.isMutatingDom = true
    try {
      for (const rec of this.records.values()) {
        if (rec.translated !== undefined && rec.node.isConnected) {
          rec.node.nodeValue = rec.translated
        }
      }
      if (this.translatedTitle !== null) {
        document.title = this.translatedTitle
      }
    } finally {
      this.isMutatingDom = false
    }

    this.setupObservers()
    for (const [parent, set] of this.parentToRecords) {
      let hasPending = false
      for (const rec of set) {
        if (rec.status !== 'done') {
          rec.status = 'pending'
          hasPending = true
        }
      }
      if (hasPending && parent.isConnected) {
        this.intersectionObserver?.observe(parent)
      }
    }

    this.recountState()
    this.state = {
      ...this.state,
      status: this.state.translatedCount >= this.state.totalCount ? 'translated' : 'translating',
      error: undefined
    }
    this.emitState()
    this.scheduleFlush()
  }

  public async toggle(defaultTargetLanguage: string): Promise<void> {
    if (this.state.status === 'translated' || this.state.status === 'translating') {
      this.showOriginal()
    } else if (this.state.status === 'original') {
      this.showTranslated()
    } else {
      await this.start(defaultTargetLanguage)
    }
  }

  public stop(): void {
    this.runId += 1
    this.pendingQueue.length = 0
    this.disconnectObservers()
    this.restoreAllToOriginal()
    this.records.clear()
    this.parentToRecords.clear()
    this.translatedTitle = null
    this.state = {
      ...this.state,
      status: 'idle',
      translatedCount: 0,
      totalCount: 0,
      error: undefined
    }
    this.emitState()
  }

  private restoreAllToOriginal(): void {
    this.isMutatingDom = true
    try {
      for (const rec of this.records.values()) {
        if (rec.node.isConnected) {
          rec.node.nodeValue = rec.original
        }
      }
      if (this.originalTitle !== null) {
        document.title = this.originalTitle
      }
    } finally {
      this.isMutatingDom = false
    }
  }

  private setupObservers(): void {
    this.disconnectObservers()

    this.intersectionObserver = new IntersectionObserver(
      entries => {
        let addedAny = false
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          const set = this.parentToRecords.get(entry.target)
          if (!set) continue
          for (const rec of set) {
            if (rec.status === 'pending') {
              rec.status = 'queued'
              this.pendingQueue.push(rec)
              addedAny = true
            }
          }
          this.intersectionObserver?.unobserve(entry.target)
        }
        if (addedAny) {
          this.scheduleFlush()
        }
      },
      {
        rootMargin: '250px 0px'
      }
    )

    if (document.body) {
      this.mutationObserver = new MutationObserver(mutations => {
        if (this.isMutatingDom) return
        if (this.state.status !== 'translating' && this.state.status !== 'translated') return

        let foundNew = false
        for (const mutation of mutations) {
          for (const added of mutation.addedNodes) {
            if (added.nodeType === Node.ELEMENT_NODE) {
              const el = added as Element
              if (!shouldSkipElement(el)) {
                const before = this.records.size
                this.collectTextNodes(el)
                if (this.records.size > before) foundNew = true
              }
            } else if (added.nodeType === Node.TEXT_NODE) {
              const textNode = added as Text
              const parent = textNode.parentElement
              if (parent && !shouldSkipElement(parent)) {
                if (this.registerTextNode(textNode, parent)) foundNew = true
              }
            }
          }
        }

        if (foundNew) {
          this.recountState()
          this.emitState()
        }
      })

      this.mutationObserver.observe(document.body, {
        childList: true,
        subtree: true
      })
    }
  }

  private disconnectObservers(): void {
    this.intersectionObserver?.disconnect()
    this.intersectionObserver = null
    this.mutationObserver?.disconnect()
    this.mutationObserver = null
    if (this.flushTimer !== null) {
      window.clearTimeout(this.flushTimer)
      this.flushTimer = null
    }
  }

  private collectTextNodes(root: Node): void {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: node => {
        const parent = node.parentElement
        if (!parent || shouldSkipElement(parent)) {
          return NodeFilter.FILTER_REJECT
        }
        const value = node.nodeValue ?? ''
        return isMeaningfulText(value) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT
      }
    })

    let current = walker.nextNode()
    while (current) {
      const textNode = current as Text
      const parent = textNode.parentElement
      if (parent) {
        this.registerTextNode(textNode, parent)
      }
      current = walker.nextNode()
    }
  }

  private registerTextNode(textNode: Text, parent: Element): boolean {
    if (this.records.has(textNode)) return false
    const original = textNode.nodeValue ?? ''
    if (!isMeaningfulText(original)) return false

    const rec: NodeRecord = {
      node: textNode,
      parent,
      original,
      status: 'pending'
    }

    // Check per-tab memory cache immediately
    const cacheKey = `${this.state.engineKey ?? ''}|${this.state.targetLanguage}|${original.trim()}`
    const cached = this.tabCache.get(cacheKey)
    if (cached !== undefined) {
      rec.translated = this.matchWhitespace(original, cached)
      rec.status = 'done'
      this.isMutatingDom = true
      try {
        textNode.nodeValue = rec.translated
      } finally {
        this.isMutatingDom = false
      }
    }

    this.records.set(textNode, rec)
    let parentSet = this.parentToRecords.get(parent)
    if (!parentSet) {
      parentSet = new Set()
      this.parentToRecords.set(parent, parentSet)
    }
    parentSet.add(rec)

    if (rec.status === 'pending') {
      this.intersectionObserver?.observe(parent)
    }
    return true
  }

  private matchWhitespace(original: string, translatedTrimmed: string): string {
    const leading = /^\s*/.exec(original)?.[0] ?? ''
    const trailing = /\s*$/.exec(original)?.[0] ?? ''
    return `${leading}${translatedTrimmed.trim()}${trailing}`
  }

  private scheduleFlush(): void {
    if (this.flushTimer !== null) return
    this.flushTimer = window.setTimeout(() => {
      this.flushTimer = null
      void this.flushQueue()
    }, 60)
  }

  private async flushQueue(): Promise<void> {
    if (this.pendingQueue.length === 0) {
      if (this.inFlightCount === 0 && this.state.status === 'translating') {
        this.recountState()
        this.state = { ...this.state, status: 'translated' }
        this.emitState()
      }
      return
    }

    const settings = await getSettings()
    const isLocal = settings.backend === 'local'
    const maxConcurrency = isLocal ? 1 : 3
    const maxBatchItems = isLocal ? 4 : 18
    const maxBatchChars = isLocal ? 600 : 2600

    while (this.inFlightCount < maxConcurrency && this.pendingQueue.length > 0) {
      const batch: NodeRecord[] = []
      let charCount = 0

      while (this.pendingQueue.length > 0 && batch.length < maxBatchItems) {
        const next = this.pendingQueue[0]
        if (!next) break
        if (!next.node.isConnected) {
          this.pendingQueue.shift()
          continue
        }
        const len = next.original.length
        if (batch.length > 0 && charCount + len > maxBatchChars) break
        this.pendingQueue.shift()
        next.status = 'translating'
        batch.push(next)
        charCount += len
      }

      if (batch.length === 0) break

      this.inFlightCount += 1
      const currentRun = this.runId
      const targetLang = this.state.targetLanguage
      const sourceLang = this.state.detectedLanguage

      void this.processBatch(batch, sourceLang, targetLang, currentRun, settings.backend).finally(
        () => {
          this.inFlightCount -= 1
          if (currentRun !== this.runId) return
          if (this.pendingQueue.length > 0) {
            this.scheduleFlush()
          } else if (this.inFlightCount === 0 && this.state.status === 'translating') {
            this.recountState()
            this.state = { ...this.state, status: 'translated' }
            this.emitState()
          }
        }
      )
    }
  }

  private async processBatch(
    batch: NodeRecord[],
    sourceLanguage: string,
    targetLanguage: string,
    currentRun: number,
    backend: 'remote' | 'local' | 'chrome-builtin'
  ): Promise<void> {
    // Deduplicate identical strings within the batch & check tab cache
    const uniqueTexts: string[] = []
    const textToIndex = new Map<string, number>()
    const recordToUniqueIdx: Array<number | null> = []

    const engineKey = this.state.engineKey ?? ''
    for (const rec of batch) {
      const trimmed = rec.original.trim()
      const cacheKey = `${engineKey}|${targetLanguage}|${trimmed}`
      const cached = this.tabCache.get(cacheKey)
      if (cached !== undefined) {
        rec.translated = this.matchWhitespace(rec.original, cached)
        rec.status = 'done'
        recordToUniqueIdx.push(null)
        continue
      }

      let idx = textToIndex.get(trimmed)
      if (idx === undefined) {
        idx = uniqueTexts.length
        uniqueTexts.push(rec.original)
        textToIndex.set(trimmed, idx)
      }
      recordToUniqueIdx.push(idx)
    }

    try {
      let translations: string[] = []
      if (uniqueTexts.length > 0) {
        translations = await this.translateTexts(
          uniqueTexts,
          sourceLanguage,
          targetLanguage,
          backend
        )
      }

      if (currentRun !== this.runId) return

      this.isMutatingDom = true
      try {
        for (let i = 0; i < batch.length; i++) {
          const rec = batch[i]
          if (!rec) continue
          const uniqueIdx = recordToUniqueIdx[i]
          if (uniqueIdx !== null && uniqueIdx !== undefined) {
            const translated = translations[uniqueIdx] ?? rec.original
            rec.translated = translated
            rec.status = 'done'
            this.tabCache.set(
              `${engineKey}|${targetLanguage}|${rec.original.trim()}`,
              translated.trim()
            )
          }
          if (rec.translated !== undefined && rec.node.isConnected) {
            rec.node.nodeValue = rec.translated
          }
        }
      } finally {
        this.isMutatingDom = false
      }

      this.recountState()
      this.emitState()
    } catch (err) {
      if (currentRun !== this.runId) return
      for (const rec of batch) {
        if (rec.status === 'translating') {
          rec.status = 'pending'
        }
      }
      this.pendingQueue.length = 0
      this.state = {
        ...this.state,
        status: 'error',
        error: err instanceof Error ? err.message : String(err)
      }
      this.emitState()
    }
  }

  private async translateTexts(
    texts: string[],
    sourceLanguage: string,
    targetLanguage: string,
    backend: 'remote' | 'local' | 'chrome-builtin'
  ): Promise<string[]> {
    if (backend === 'chrome-builtin') {
      return translateWithChromeBuiltin(texts, sourceLanguage, targetLanguage)
    }

    const res = (await browser.runtime.sendMessage({
      type: 'TRANSLATE_BATCH',
      texts,
      sourceLanguage,
      targetLanguage
    } satisfies RuntimeRequest)) as StandardResponse<{ translations: string[] }>

    if (!res?.ok) {
      throw new Error(res?.error || 'Translation request failed.')
    }
    return res.translations
  }

  private translatePageTitle(currentRun: number, targetLanguage: string): void {
    const title = document.title?.trim()
    if (!title || !isMeaningfulText(title)) return
    if (this.originalTitle === null) {
      this.originalTitle = document.title
    }

    void (async () => {
      try {
        const settings = await getSettings()
        const [translated] = await this.translateTexts(
          [this.originalTitle ?? title],
          this.state.detectedLanguage,
          targetLanguage,
          settings.backend
        )
        if (currentRun !== this.runId || !translated) return
        this.translatedTitle = translated
        document.title = translated
      } catch {
        // Non-fatal if title translation fails
      }
    })()
  }

  private recountState(): void {
    let translatedCount = 0
    for (const rec of this.records.values()) {
      if (rec.status === 'done') translatedCount += 1
    }
    this.state = {
      ...this.state,
      translatedCount,
      totalCount: this.records.size
    }
  }

  private emitState(): void {
    this.onStateChange(this.getState())
  }
}
