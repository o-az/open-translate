import { useCallback, useEffect, useRef, useState } from 'react'

import { checkChromeBuiltinAvailability } from '#lib/engines/chrome-builtin.ts'
import {
  CheckIcon,
  ChevronDownIcon,
  DownloadIcon,
  EyeIcon,
  EyeOffIcon,
  RefreshIcon,
  TrashIcon
} from '#lib/icons.tsx'
import { getLanguageName, LANGUAGES } from '#lib/languages.ts'
import { getSettings, saveSettings } from '#lib/storage.ts'
import { LOCAL_MODELS, REMOTE_PROVIDER_PRESETS } from '#lib/types.ts'
import type {
  BackendType,
  LocalEngine,
  ModelProgressEvent,
  RemoteModelOption,
  RemoteProvider,
  RuntimeRequest,
  Settings,
  StandardResponse
} from '#lib/types.ts'

const BACKEND_ORDER: readonly BackendType[] = ['remote', 'local', 'chrome-builtin']

function formatModelOptionLabel(model: RemoteModelOption): string {
  const parts: string[] = []
  if (model.name && model.name !== model.id) {
    parts.push(model.name)
  }
  if (model.promptPerMillion !== undefined && model.completionPerMillion !== undefined) {
    if (model.promptPerMillion === 0 && model.completionPerMillion === 0) {
      parts.push('free')
    } else {
      parts.push(`$${model.promptPerMillion}/$${model.completionPerMillion} per 1M`)
    }
  }
  return parts.join(' · ')
}

interface DownloadProgressState {
  modelId: string
  progress: number
  status: string
  error?: string
}

export default function App() {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [showKey, setShowKey] = useState(false)
  const [savedToast, setSavedToast] = useState(false)
  const [testState, setTestState] = useState<{
    status: 'idle' | 'testing' | 'ok' | 'error'
    message?: string
  }>({ status: 'idle' })
  const [downloadState, setDownloadState] = useState<DownloadProgressState | null>(null)
  const [builtinStatus, setBuiltinStatus] = useState<string>('checking')
  const [cacheCount, setCacheCount] = useState<number>(0)
  const [remoteModelsState, setRemoteModelsState] = useState<{
    status: 'idle' | 'loading' | 'loaded' | 'error'
    models: RemoteModelOption[]
    error?: string
  }>({ status: 'idle', models: [] })
  const modelFetchSeqRef = useRef(0)

  const fetchRemoteModels = useCallback(async (force = false) => {
    const seq = ++modelFetchSeqRef.current
    setRemoteModelsState(prev => ({ ...prev, status: 'loading', error: undefined }))
    try {
      const res = (await browser.runtime.sendMessage({
        type: 'LIST_REMOTE_MODELS',
        force
      } satisfies RuntimeRequest)) as StandardResponse<{
        models: RemoteModelOption[]
        cached?: boolean
      }>
      if (seq !== modelFetchSeqRef.current) return
      if (res?.ok) {
        setRemoteModelsState({ status: 'loaded', models: res.models })
      } else {
        setRemoteModelsState({
          status: 'error',
          models: [],
          error: force ? res?.error || 'Failed to fetch models.' : undefined
        })
      }
    } catch (err) {
      if (seq !== modelFetchSeqRef.current) return
      setRemoteModelsState({
        status: 'error',
        models: [],
        error: force ? (err instanceof Error ? err.message : String(err)) : undefined
      })
    }
  }, [])

  const refreshCacheStats = useCallback(async () => {
    try {
      const res = (await browser.runtime.sendMessage({
        type: 'CACHE_STATS'
      } satisfies RuntimeRequest)) as StandardResponse<{ count: number }>
      if (res?.ok) setCacheCount(res.count)
    } catch {
      // Ignore
    }
  }, [])

  useEffect(() => {
    void getSettings().then(s => {
      setSettings(s)
      void checkChromeBuiltinAvailability(
        'es',
        s.targetLanguage === 'es' ? 'en' : s.targetLanguage
      ).then(setBuiltinStatus)
    })
    void refreshCacheStats()

    const onMessage = (message: unknown) => {
      const ev = message as ModelProgressEvent | undefined
      if (!ev || typeof ev !== 'object' || ev.type !== 'LOCAL_MODEL_PROGRESS') return
      setDownloadState({
        modelId: ev.modelId,
        progress: ev.progress,
        status: ev.status,
        error: ev.error
      })
      if (ev.done) {
        void getSettings().then(setSettings)
      }
    }

    browser.runtime.onMessage.addListener(onMessage)
    return () => {
      browser.runtime.onMessage.removeListener(onMessage)
    }
  }, [refreshCacheStats])

  const remoteProvider = settings?.remote.provider
  const remoteHasKey = Boolean(settings?.remote.apiKey.trim())
  const remoteCustomBaseUrl = settings?.remote.customBaseUrl.trim() ?? ''
  const isRemoteBackend = settings?.backend === 'remote'

  useEffect(() => {
    if (!isRemoteBackend || !remoteProvider) return
    const canFetch =
      remoteProvider === 'openrouter' ||
      (remoteProvider === 'openai' && remoteHasKey) ||
      (remoteProvider === 'custom' && Boolean(remoteCustomBaseUrl))

    if (!canFetch) {
      modelFetchSeqRef.current++
      setRemoteModelsState({ status: 'idle', models: [] })
      return
    }

    void fetchRemoteModels(false)
  }, [isRemoteBackend, remoteProvider, remoteHasKey, remoteCustomBaseUrl, fetchRemoteModels])

  const persist = async (next: Settings) => {
    const saved = await saveSettings(next)
    setSettings(saved)
    setSavedToast(true)
    window.setTimeout(() => setSavedToast(false), 1200)
  }

  if (!settings) return null

  const preset = REMOTE_PROVIDER_PRESETS[settings.remote.provider]
  const filteredModels = LOCAL_MODELS.filter(m => m.engine === settings.local.engine)
  const backendIndex = Math.max(0, BACKEND_ORDER.indexOf(settings.backend))
  const localEngineIndex = settings.local.engine === 'webllm' ? 1 : 0
  const builtinAvailable = builtinStatus === 'available' || builtinStatus === 'downloadable'

  const handleBackendChange = (backend: BackendType) => {
    void persist({ ...settings, backend })
  }

  const handleProviderChange = (provider: RemoteProvider) => {
    const nextPreset = REMOTE_PROVIDER_PRESETS[provider]
    void persist({
      ...settings,
      remote: {
        ...settings.remote,
        provider,
        model: nextPreset.defaultModel
      }
    })
    setTestState({ status: 'idle' })
  }

  const handleTestRemote = async () => {
    setTestState({ status: 'testing' })
    try {
      const res = (await browser.runtime.sendMessage({
        type: 'TEST_REMOTE_CONNECTION'
      } satisfies RuntimeRequest)) as StandardResponse<{ sample: string }>
      if (res?.ok) {
        setTestState({ status: 'ok', message: `"Hello world" → "${res.sample}"` })
      } else {
        setTestState({ status: 'error', message: res?.error || 'Connection failed.' })
      }
    } catch (err) {
      setTestState({
        status: 'error',
        message: err instanceof Error ? err.message : String(err)
      })
    }
  }

  const handleLocalEngineChange = (engine: LocalEngine) => {
    const firstModel = LOCAL_MODELS.find(m => m.engine === engine)
    void persist({
      ...settings,
      local: {
        ...settings.local,
        engine,
        modelId: firstModel?.id ?? settings.local.modelId
      }
    })
  }

  const handleDownloadAndUse = async (engine: LocalEngine, modelId: string) => {
    await persist({
      ...settings,
      backend: 'local',
      local: {
        ...settings.local,
        engine,
        modelId
      }
    })

    setDownloadState({
      modelId,
      progress: 1,
      status: 'Downloading…'
    })

    try {
      const res = (await browser.runtime.sendMessage({
        type: 'LOCAL_DOWNLOAD_MODEL',
        engine,
        modelId
      } satisfies RuntimeRequest)) as StandardResponse
      if (!res?.ok) {
        setDownloadState({
          modelId,
          progress: 0,
          status: 'Failed',
          error: res?.error || 'Download failed.'
        })
        return
      }
      const refreshed = await getSettings()
      setSettings(refreshed)
      setDownloadState({
        modelId,
        progress: 100,
        status: 'Ready'
      })
    } catch (err) {
      setDownloadState({
        modelId,
        progress: 0,
        status: 'Failed',
        error: err instanceof Error ? err.message : String(err)
      })
    }
  }

  const handleDeleteModel = async (engine: LocalEngine, modelId: string) => {
    await browser.runtime.sendMessage({
      type: 'LOCAL_DELETE_MODEL',
      engine,
      modelId
    } satisfies RuntimeRequest)
    const refreshed = await getSettings()
    setSettings(refreshed)
    if (downloadState?.modelId === modelId) {
      setDownloadState(null)
    }
  }

  const handleClearCache = async () => {
    await browser.runtime.sendMessage({ type: 'CACHE_CLEAR' } satisfies RuntimeRequest)
    await refreshCacheStats()
  }

  const handleAddNeverTranslate = (code: string) => {
    if (!code) return
    if (settings.neverTranslateLanguages.includes(code)) return
    void persist({
      ...settings,
      neverTranslateLanguages: [...settings.neverTranslateLanguages, code]
    })
  }

  const handleRemoveNeverTranslate = (code: string) => {
    void persist({
      ...settings,
      neverTranslateLanguages: settings.neverTranslateLanguages.filter(c => c !== code)
    })
  }

  const availableNeverLanguages = LANGUAGES.filter(
    lang => !settings.neverTranslateLanguages.includes(lang.code)
  )

  return (
    <div className='prefs-page'>
      <div className='prefs-col'>
        <header className='prefs-header'>
          <div className='prefs-brand'>
            <img
              src='/icon/icon.svg'
              width={24}
              height={24}
              alt=''
            />
            <h1>OpenTranslate</h1>
          </div>
          <span className={`saved-pill ${savedToast ? 'visible' : ''}`}>
            <CheckIcon size={12} />
            Saved
          </span>
        </header>

        {/* Active Engine */}
        <section className='prefs-section'>
          <h2 className='prefs-section-title'>Engine</h2>
          <div className='prefs-group'>
            <div className='prefs-row-block'>
              <div
                className='segmented'
                role='tablist'
                aria-label='Active translation engine'>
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
                  onClick={() => handleBackendChange('remote')}>
                  Remote LLM
                </button>
                <button
                  type='button'
                  role='tab'
                  aria-selected={settings.backend === 'local'}
                  className={`segmented-btn ${settings.backend === 'local' ? 'active' : ''}`}
                  onClick={() => handleBackendChange('local')}>
                  In-Browser
                </button>
                <button
                  type='button'
                  role='tab'
                  aria-selected={settings.backend === 'chrome-builtin'}
                  className={`segmented-btn ${settings.backend === 'chrome-builtin' ? 'active' : ''}`}
                  onClick={() => handleBackendChange('chrome-builtin')}>
                  Chrome Built-in
                </button>
              </div>
            </div>

            {settings.backend === 'remote' && (
              <>
                <div className='prefs-row'>
                  <label
                    htmlFor='remote-provider'
                    className='prefs-label'>
                    Provider
                  </label>
                  <div className='prefs-control'>
                    <div className='select-wrap'>
                      <select
                        id='remote-provider'
                        className='select'
                        value={settings.remote.provider}
                        onChange={e => handleProviderChange(e.target.value as RemoteProvider)}>
                        <option value='openai'>OpenAI</option>
                        <option value='openrouter'>OpenRouter</option>
                        <option value='custom'>Custom (OpenAI-compatible)</option>
                      </select>
                      <span className='select-chevron'>
                        <ChevronDownIcon size={12} />
                      </span>
                    </div>
                  </div>
                </div>

                {settings.remote.provider === 'custom' && (
                  <div className='prefs-row'>
                    <label
                      htmlFor='remote-base-url'
                      className='prefs-label'>
                      Endpoint
                    </label>
                    <div className='prefs-control'>
                      <input
                        id='remote-base-url'
                        className='input mono'
                        type='url'
                        placeholder='http://localhost:11434/v1'
                        value={settings.remote.customBaseUrl}
                        onChange={e =>
                          void persist({
                            ...settings,
                            remote: { ...settings.remote, customBaseUrl: e.target.value }
                          })
                        }
                      />
                    </div>
                  </div>
                )}

                <div className='prefs-row'>
                  <label
                    htmlFor='remote-api-key'
                    className='prefs-label'>
                    API Key
                  </label>
                  <div className='prefs-control prefs-inline-row'>
                    <input
                      id='remote-api-key'
                      className='input mono'
                      type={showKey ? 'text' : 'password'}
                      placeholder={preset.placeholderKey}
                      value={settings.remote.apiKey}
                      onChange={e =>
                        void persist({
                          ...settings,
                          remote: { ...settings.remote, apiKey: e.target.value }
                        })
                      }
                    />
                    <button
                      type='button'
                      className='btn btn-secondary btn-icon'
                      title={showKey ? 'Hide' : 'Show'}
                      aria-label={showKey ? 'Hide API key' : 'Show API key'}
                      onClick={() => setShowKey(v => !v)}>
                      {showKey ? <EyeOffIcon size={13} /> : <EyeIcon size={13} />}
                    </button>
                  </div>
                </div>

                <div className='prefs-row-block'>
                  <div
                    className='prefs-inline-row'
                    style={{ justifyContent: 'space-between' }}>
                    <div className='inline-flex'>
                      <label
                        htmlFor='remote-model'
                        className='prefs-label'>
                        Model
                      </label>
                      {remoteModelsState.status === 'loading' && (
                        <span className='status-text'>Loading…</span>
                      )}
                      {remoteModelsState.status === 'loaded' &&
                        remoteModelsState.models.length > 0 && (
                          <span className='status-text mono tabular'>
                            {remoteModelsState.models.length}
                          </span>
                        )}
                    </div>
                    <div className='prefs-control prefs-inline-row'>
                      <input
                        id='remote-model'
                        className='input mono'
                        type='text'
                        list='remote-models-list'
                        placeholder={preset.defaultModel}
                        value={settings.remote.model}
                        onChange={e =>
                          void persist({
                            ...settings,
                            remote: { ...settings.remote, model: e.target.value }
                          })
                        }
                      />
                      <datalist id='remote-models-list'>
                        {remoteModelsState.models.map(model => {
                          const label = formatModelOptionLabel(model)
                          return (
                            <option
                              key={model.id}
                              value={model.id}>
                              {label || model.id}
                            </option>
                          )
                        })}
                      </datalist>
                      <button
                        type='button'
                        className='btn btn-secondary btn-icon'
                        title={`Refresh models from ${preset.label}`}
                        aria-label={`Refresh models from ${preset.label}`}
                        disabled={
                          remoteModelsState.status === 'loading' ||
                          (settings.remote.provider === 'openai' && !remoteHasKey) ||
                          (settings.remote.provider === 'custom' && !remoteCustomBaseUrl)
                        }
                        onClick={() => void fetchRemoteModels(true)}>
                        <RefreshIcon
                          size={13}
                          className={remoteModelsState.status === 'loading' ? 'spin' : undefined}
                        />
                      </button>
                    </div>
                  </div>
                  <div className='chip-row'>
                    {(settings.remote.provider === 'custom' && remoteModelsState.models.length > 0
                      ? remoteModelsState.models.slice(0, 6).map(m => m.id)
                      : preset.suggestedModels
                    ).map(modelName => (
                      <button
                        key={modelName}
                        type='button'
                        className={`chip ${settings.remote.model === modelName ? 'active' : ''}`}
                        onClick={() =>
                          void persist({
                            ...settings,
                            remote: { ...settings.remote, model: modelName }
                          })
                        }>
                        {modelName}
                      </button>
                    ))}
                  </div>
                  {remoteModelsState.error && (
                    <div className='note note-err'>{remoteModelsState.error}</div>
                  )}
                </div>

                <div className='prefs-row'>
                  <span className='prefs-label'>Connection</span>
                  <div className='prefs-inline-row'>
                    {testState.status === 'ok' && testState.message && (
                      <span className='status-text ok mono'>{testState.message}</span>
                    )}
                    <button
                      type='button'
                      className='btn btn-secondary btn-sm'
                      disabled={testState.status === 'testing'}
                      onClick={() => void handleTestRemote()}>
                      {testState.status === 'testing' ? 'Testing…' : 'Test'}
                    </button>
                  </div>
                </div>

                {testState.status === 'error' && testState.message && (
                  <div className='prefs-row-block'>
                    <div className='note note-err'>{testState.message}</div>
                  </div>
                )}
              </>
            )}

            {settings.backend === 'local' && (
              <>
                <div className='prefs-row'>
                  <span className='prefs-label'>Runtime</span>
                  <div className='prefs-control'>
                    <div
                      className='segmented segmented-2'
                      role='tablist'
                      aria-label='Local runtime'>
                      <span
                        className='segmented-thumb'
                        style={{
                          width: 'calc((100% - 4px) / 2)',
                          transform: `translateX(${localEngineIndex * 100}%)`
                        }}
                      />
                      <button
                        type='button'
                        role='tab'
                        aria-selected={settings.local.engine === 'transformers'}
                        className={`segmented-btn ${settings.local.engine === 'transformers' ? 'active' : ''}`}
                        onClick={() => handleLocalEngineChange('transformers')}>
                        Transformers.js
                      </button>
                      <button
                        type='button'
                        role='tab'
                        aria-selected={settings.local.engine === 'webllm'}
                        className={`segmented-btn ${settings.local.engine === 'webllm' ? 'active' : ''}`}
                        onClick={() => handleLocalEngineChange('webllm')}>
                        WebLLM
                      </button>
                    </div>
                  </div>
                </div>

                {filteredModels.map(spec => {
                  const isSelected =
                    settings.local.engine === spec.engine && settings.local.modelId === spec.id
                  const isDownloaded = settings.local.downloadedModels.includes(spec.id)
                  const isDownloading =
                    downloadState?.modelId === spec.id &&
                    downloadState.progress > 0 &&
                    downloadState.progress < 100 &&
                    !downloadState.error

                  return (
                    <div
                      key={spec.id}
                      className='model-line'>
                      <div className='model-line-top'>
                        <div className='model-line-info'>
                          <span className='model-line-name'>{spec.name}</span>
                          <span className='model-line-size'>{spec.sizeLabel}</span>
                          {isDownloaded && (
                            <span
                              className='dot ok'
                              title='Cached'
                            />
                          )}
                        </div>

                        <div className='model-line-actions'>
                          <button
                            type='button'
                            className={`btn btn-sm ${isSelected ? 'btn-secondary' : 'btn-primary'}`}
                            disabled={isDownloading}
                            onClick={() => void handleDownloadAndUse(spec.engine, spec.id)}>
                            {isDownloading ? (
                              <span className='mono tabular'>{downloadState.progress}%</span>
                            ) : isDownloaded ? (
                              isSelected ? (
                                <>
                                  <CheckIcon size={12} />
                                  Active
                                </>
                              ) : (
                                'Use'
                              )
                            ) : (
                              <>
                                <DownloadIcon size={12} />
                                Download
                              </>
                            )}
                          </button>

                          {isDownloaded && (
                            <button
                              type='button'
                              className='btn btn-danger-ghost btn-icon-sm'
                              title='Delete cached model'
                              aria-label={`Delete ${spec.name}`}
                              disabled={isDownloading}
                              onClick={() => void handleDeleteModel(spec.engine, spec.id)}>
                              <TrashIcon size={13} />
                            </button>
                          )}
                        </div>
                      </div>

                      {downloadState?.modelId === spec.id && (
                        <>
                          {downloadState.error ? (
                            <div className='note note-err'>{downloadState.error}</div>
                          ) : (
                            <>
                              <div className='progress-track'>
                                <div
                                  className='progress-fill'
                                  style={{ width: `${downloadState.progress}%` }}
                                />
                              </div>
                              <span className='status-text mono tabular'>
                                {downloadState.status}
                              </span>
                            </>
                          )}
                        </>
                      )}
                    </div>
                  )
                })}
              </>
            )}

            {settings.backend === 'chrome-builtin' && (
              <div className='prefs-row'>
                <span className='prefs-label'>Chrome Translator API</span>
                <span className={`inline-flex status-text ${builtinAvailable ? 'ok' : ''}`}>
                  <span className={`dot ${builtinAvailable ? 'ok' : ''}`} />
                  {builtinStatus === 'checking'
                    ? 'Checking…'
                    : builtinStatus === 'unsupported'
                      ? 'Unsupported in this browser'
                      : builtinStatus}
                </span>
              </div>
            )}
          </div>
        </section>

        {/* Preferences */}
        <section className='prefs-section'>
          <h2 className='prefs-section-title'>Preferences</h2>
          <div className='prefs-group'>
            <div className='prefs-row'>
              <label
                htmlFor='default-target-lang'
                className='prefs-label'>
                Default language
              </label>
              <div className='prefs-control'>
                <div className='select-wrap'>
                  <select
                    id='default-target-lang'
                    className='select'
                    value={settings.targetLanguage}
                    onChange={e => void persist({ ...settings, targetLanguage: e.target.value })}>
                    {LANGUAGES.map(lang => (
                      <option
                        key={lang.code}
                        value={lang.code}>
                        {lang.name}
                      </option>
                    ))}
                  </select>
                  <span className='select-chevron'>
                    <ChevronDownIcon size={12} />
                  </span>
                </div>
              </div>
            </div>

            <div className='prefs-row'>
              <span className='prefs-label'>Auto-detect prompt</span>
              <button
                type='button'
                role='switch'
                aria-checked={settings.autoDetectPrompt}
                aria-label='Auto-detect prompt'
                className='switch'
                onClick={() =>
                  void persist({ ...settings, autoDetectPrompt: !settings.autoDetectPrompt })
                }>
                <span className='switch-thumb' />
              </button>
            </div>

            <div className='prefs-row-block'>
              <div
                className='prefs-inline-row'
                style={{ justifyContent: 'space-between' }}>
                <label
                  htmlFor='never-translate-add'
                  className='prefs-label'>
                  Never translate
                </label>
                <div className='prefs-control'>
                  <div className='select-wrap'>
                    <select
                      id='never-translate-add'
                      className='select'
                      value=''
                      onChange={e => handleAddNeverTranslate(e.target.value)}>
                      <option
                        value=''
                        disabled>
                        Add language…
                      </option>
                      {availableNeverLanguages.map(lang => (
                        <option
                          key={lang.code}
                          value={lang.code}>
                          {lang.name}
                        </option>
                      ))}
                    </select>
                    <span className='select-chevron'>
                      <ChevronDownIcon size={12} />
                    </span>
                  </div>
                </div>
              </div>

              {settings.neverTranslateLanguages.length > 0 && (
                <div className='chip-row'>
                  {settings.neverTranslateLanguages.map(code => (
                    <button
                      key={code}
                      type='button'
                      className='chip'
                      title={`Remove ${getLanguageName(code)}`}
                      onClick={() => handleRemoveNeverTranslate(code)}>
                      {getLanguageName(code)} ×
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className='prefs-row'>
              <span className='prefs-label'>Persistent cache</span>
              <button
                type='button'
                role='switch'
                aria-checked={settings.persistentCache}
                aria-label='Persistent cache'
                className='switch'
                onClick={() =>
                  void persist({ ...settings, persistentCache: !settings.persistentCache })
                }>
                <span className='switch-thumb' />
              </button>
            </div>

            <div className='prefs-row'>
              <span className='prefs-label'>Cached phrases</span>
              <div className='prefs-inline-row'>
                <span className='status-text mono tabular'>{cacheCount}</span>
                <button
                  type='button'
                  className='btn btn-secondary btn-sm'
                  disabled={cacheCount === 0}
                  onClick={() => void handleClearCache()}>
                  Clear
                </button>
              </div>
            </div>

            <div className='prefs-row'>
              <span className='prefs-label'>Shortcut</span>
              <span className='status-text mono'>Alt+Shift+T</span>
            </div>
          </div>
        </section>
      </div>
    </div>
  )
}
