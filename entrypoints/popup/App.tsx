import { useCallback, useEffect, useState } from 'react'

import { isChromeBuiltinTranslatorSupported } from '#lib/engines/chrome-builtin.ts'
import { ArrowRightIcon, ChevronDownIcon, RefreshIcon, SettingsIcon } from '#lib/icons.tsx'
import { LANGUAGES, normalizeLangCode } from '#lib/languages.ts'
import { getSettings, saveSettings } from '#lib/storage.ts'
import { getEngineKey, LOCAL_MODELS, REMOTE_PROVIDER_PRESETS } from '#lib/types.ts'
import type {
  BackendType,
  ContentScriptCommand,
  PageTranslationState,
  RuntimeRequest,
  Settings
} from '#lib/types.ts'

const BACKEND_ORDER: readonly BackendType[] = ['remote', 'local', 'chrome-builtin']

async function getActiveTabId(): Promise<number | null> {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true })
  return tab?.id ?? null
}

async function sendToActiveTab(
  cmd: ContentScriptCommand,
  allowInject = false
): Promise<{ ok: boolean; state?: PageTranslationState }> {
  const tabId = await getActiveTabId()
  if (tabId === null) return { ok: false }
  try {
    return (await browser.tabs.sendMessage(tabId, cmd)) as {
      ok: boolean
      state?: PageTranslationState
    }
  } catch {
    if (!allowInject) return { ok: false }
  }

  // Programmatically inject content script on already-loaded / background tabs
  try {
    const injected = (await browser.runtime.sendMessage({
      type: 'ENSURE_TAB_READY',
      tabId
    } satisfies RuntimeRequest)) as { ok?: boolean } | undefined
    if (!injected?.ok) return { ok: false }
    return (await browser.tabs.sendMessage(tabId, cmd)) as {
      ok: boolean
      state?: PageTranslationState
    }
  } catch {
    return { ok: false }
  }
}

export default function App() {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [pageState, setPageState] = useState<PageTranslationState | null>(null)
  const [restrictedPage, setRestrictedPage] = useState(false)
  const [busy, setBusy] = useState(false)

  const refreshState = useCallback(async (allowInject = false) => {
    const res = await sendToActiveTab({ type: 'GET_PAGE_STATE' }, allowInject)
    if (res?.ok && res.state) {
      setPageState(res.state)
      setRestrictedPage(false)
    } else {
      setRestrictedPage(true)
    }
  }, [])

  useEffect(() => {
    void getSettings().then(setSettings)
    void refreshState(true)
    const timer = window.setInterval(() => {
      void refreshState(false)
    }, 900)
    return () => window.clearInterval(timer)
  }, [refreshState])

  if (!settings) return null

  const updateBackend = async (backend: BackendType) => {
    const next = await saveSettings({ ...settings, backend })
    setSettings(next)
  }

  const updateSourceLanguage = async (sourceLanguage: string) => {
    const res = await sendToActiveTab({ type: 'SET_SOURCE_LANGUAGE', sourceLanguage }, true)
    if (res?.ok && res.state) setPageState(res.state)
    if (pageState && (pageState.status === 'translated' || pageState.status === 'translating')) {
      const reRes = await sendToActiveTab(
        {
          type: 'RETRANSLATE_PAGE',
          sourceLanguage,
          targetLanguage: settings.targetLanguage
        },
        true
      )
      if (reRes?.ok && reRes.state) setPageState(reRes.state)
    }
  }

  const updateTargetLanguage = async (targetLanguage: string) => {
    const next = await saveSettings({ ...settings, targetLanguage })
    setSettings(next)
    if (pageState && (pageState.status === 'translated' || pageState.status === 'translating')) {
      const res = await sendToActiveTab({ type: 'RETRANSLATE_PAGE', targetLanguage }, true)
      if (res?.ok && res.state) setPageState(res.state)
    }
  }

  const handlePrimaryAction = async () => {
    setBusy(true)
    try {
      if (
        pageState?.status === 'translated' ||
        pageState?.status === 'translating' ||
        pageState?.status === 'original'
      ) {
        const res = await sendToActiveTab({ type: 'TOGGLE_ORIGINAL' })
        if (res?.ok && res.state) setPageState(res.state)
      } else {
        const res = await sendToActiveTab({
          type: 'START_TRANSLATION',
          targetLanguage: settings.targetLanguage
        })
        if (res?.ok && res.state) setPageState(res.state)
      }
    } finally {
      setBusy(false)
    }
  }

  const handleRetranslate = async () => {
    setBusy(true)
    try {
      const res = await sendToActiveTab({
        type: 'RETRANSLATE_PAGE',
        targetLanguage: settings.targetLanguage
      })
      if (res?.ok && res.state) setPageState(res.state)
    } finally {
      setBusy(false)
    }
  }

  const openOptions = () => {
    void browser.runtime.openOptionsPage()
  }

  const remotePreset = REMOTE_PROVIDER_PRESETS[settings.remote.provider]
  const missingApiKey =
    settings.backend === 'remote' && remotePreset.requiresKey && !settings.remote.apiKey.trim()
  const localModelSpec = LOCAL_MODELS.find(m => m.id === settings.local.modelId)
  const localDownloaded = settings.local.downloadedModels.includes(settings.local.modelId)
  const chromeBuiltinSupported = isChromeBuiltinTranslatorSupported()

  const currentEngineKey = getEngineKey(settings)
  const hasSession =
    pageState?.status === 'translated' ||
    pageState?.status === 'translating' ||
    pageState?.status === 'original'
  const engineChanged =
    hasSession && Boolean(pageState?.engineKey) && pageState?.engineKey !== currentEngineKey

  const sourceValue = (() => {
    const normalized = normalizeLangCode(pageState?.detectedLanguage)
    if (normalized === 'und') return 'und'
    return LANGUAGES.some(l => l.code === normalized) ? normalized : 'und'
  })()

  let primaryLabel = 'Translate'
  if (pageState?.status === 'translating' || pageState?.status === 'translated') {
    primaryLabel = 'Show original'
  } else if (pageState?.status === 'original') {
    primaryLabel = 'Show translated'
  }

  const backendIndex = Math.max(0, BACKEND_ORDER.indexOf(settings.backend))
  const backendShortLabel =
    settings.backend === 'remote'
      ? remotePreset.label
      : settings.backend === 'local'
        ? 'Local'
        : 'Built-in'

  return (
    <div className='popup'>
      <div className='popup-top'>
        <div className='popup-title'>
          <img
            src='/icon/icon.svg'
            width={18}
            height={18}
            alt=''
          />
          <span>OpenTranslate</span>
        </div>
        <button
          type='button'
          className='btn btn-ghost btn-icon-sm'
          title='Preferences'
          aria-label='Preferences'
          onClick={openOptions}>
          <SettingsIcon size={14} />
        </button>
      </div>

      {restrictedPage ? (
        <div className='popup-meta'>Unavailable on this page.</div>
      ) : (
        <>
          <div className='lang-row'>
            <div className='select-wrap'>
              <select
                className='select'
                aria-label='Source language'
                value={sourceValue}
                onChange={e => void updateSourceLanguage(e.target.value)}>
                <option value='und'>Auto</option>
                {LANGUAGES.map(lang => (
                  <option
                    key={lang.code}
                    value={lang.code}>
                    {lang.name}
                  </option>
                ))}
              </select>
              <span className='select-chevron'>
                <ChevronDownIcon size={11} />
              </span>
            </div>
            <span className='lang-arrow'>
              <ArrowRightIcon size={12} />
            </span>
            <div className='select-wrap'>
              <select
                className='select'
                aria-label='Target language'
                value={settings.targetLanguage}
                onChange={e => void updateTargetLanguage(e.target.value)}>
                {LANGUAGES.map(lang => (
                  <option
                    key={lang.code}
                    value={lang.code}>
                    {lang.name}
                  </option>
                ))}
              </select>
              <span className='select-chevron'>
                <ChevronDownIcon size={11} />
              </span>
            </div>
          </div>

          {pageState?.status === 'translating' && (
            <div className='popup-meta'>
              <span className='inline-flex'>
                <span className='dot peach pulse' />
                Translating
              </span>
              <span className='mono tabular'>
                {pageState.translatedCount}/{pageState.totalCount}
              </span>
            </div>
          )}

          {pageState?.status === 'translated' && (
            <div className='popup-meta'>
              <span className='inline-flex'>
                <span className='dot ok' />
                Translated
              </span>
              <span className='mono tabular'>
                {pageState.translatedCount}/{pageState.totalCount}
              </span>
            </div>
          )}

          {pageState?.status === 'error' && pageState.error && (
            <div className='note note-err'>{pageState.error}</div>
          )}

          {missingApiKey && (
            <div className='note note-err'>
              Missing {remotePreset.label} key —{' '}
              <button
                type='button'
                className='link-btn'
                onClick={openOptions}>
                Preferences
              </button>
            </div>
          )}

          <div className='action-row'>
            {engineChanged ? (
              <>
                <button
                  type='button'
                  className='btn btn-primary btn-full'
                  disabled={busy || missingApiKey}
                  onClick={() => void handleRetranslate()}>
                  <RefreshIcon size={13} />
                  Re-translate ({backendShortLabel})
                </button>
                <button
                  type='button'
                  className='btn btn-secondary'
                  disabled={busy}
                  onClick={() => void handlePrimaryAction()}>
                  {pageState?.status === 'original' ? 'Translated' : 'Original'}
                </button>
              </>
            ) : (
              <>
                <button
                  type='button'
                  className={`btn btn-full ${
                    pageState?.status === 'translated' || pageState?.status === 'translating'
                      ? 'btn-secondary'
                      : 'btn-primary'
                  }`}
                  disabled={busy || missingApiKey}
                  onClick={() => void handlePrimaryAction()}>
                  {primaryLabel}
                </button>
                {hasSession && (
                  <button
                    type='button'
                    className='btn btn-secondary btn-icon'
                    title='Re-translate'
                    aria-label='Re-translate'
                    disabled={busy || missingApiKey}
                    onClick={() => void handleRetranslate()}>
                    <RefreshIcon size={13} />
                  </button>
                )}
              </>
            )}
          </div>
        </>
      )}

      <div className='popup-divider' />

      <div
        className='segmented'
        role='tablist'
        aria-label='Translation engine'>
        <span
          className='segmented-thumb'
          style={{
            width: 'calc((100% - 4px) / 3)',
            transform: `translateX(${backendIndex * 100}%)`
          }}
        />
        <button
          type='button'
          role='tab'
          aria-selected={settings.backend === 'remote'}
          className={`segmented-btn ${settings.backend === 'remote' ? 'active' : ''}`}
          onClick={() => void updateBackend('remote')}>
          Remote
        </button>
        <button
          type='button'
          role='tab'
          aria-selected={settings.backend === 'local'}
          className={`segmented-btn ${settings.backend === 'local' ? 'active' : ''}`}
          onClick={() => void updateBackend('local')}>
          Local
        </button>
        <button
          type='button'
          role='tab'
          aria-selected={settings.backend === 'chrome-builtin'}
          className={`segmented-btn ${settings.backend === 'chrome-builtin' ? 'active' : ''}`}
          onClick={() => void updateBackend('chrome-builtin')}>
          Built-in
        </button>
      </div>

      <div className='popup-bottom'>
        {settings.backend === 'remote' && (
          <>
            <span>{remotePreset.label}</span>
            <span className='popup-model-tag'>{settings.remote.model}</span>
          </>
        )}
        {settings.backend === 'local' && (
          <>
            <span>{localModelSpec?.name ?? settings.local.modelId}</span>
            <span className='inline-flex'>
              <span className={`dot ${localDownloaded ? 'ok' : ''}`} />
              {localDownloaded ? 'Cached' : 'Not cached'}
            </span>
          </>
        )}
        {settings.backend === 'chrome-builtin' && (
          <>
            <span>Chrome Translator</span>
            <span className='inline-flex'>
              <span className={`dot ${chromeBuiltinSupported ? 'ok' : ''}`} />
              {chromeBuiltinSupported ? 'Ready' : 'Unsupported'}
            </span>
          </>
        )}
      </div>
    </div>
  )
}
