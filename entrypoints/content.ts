import { PageTranslator } from '#lib/dom-translator.ts'
import { FloatingTranslateBar } from '#lib/floating-bar.ts'
import { normalizeLangCode } from '#lib/languages.ts'
import { getSettings, updateSettings } from '#lib/storage.ts'
import type { ContentScriptCommand, RuntimeRequest } from '#lib/types.ts'

async function detectPageLanguage(): Promise<string> {
  // 1. Ask background to run browser.tabs.detectLanguage (uses Chrome/Firefox CLD)
  try {
    const res = (await browser.runtime.sendMessage({
      type: 'DETECT_TAB_LANGUAGE'
    } satisfies RuntimeRequest)) as { ok?: boolean; language?: string } | undefined
    if (res?.ok && res.language && res.language !== 'und') {
      return normalizeLangCode(res.language)
    }
  } catch {
    // Fallback below
  }

  // 2. Fallback to <html lang="...">
  const htmlLang = document.documentElement.lang
  if (htmlLang) {
    return normalizeLangCode(htmlLang)
  }

  return 'und'
}

export default defineContentScript({
  matches: ['<all_urls>'],
  runAt: 'document_idle',
  main() {
    if (window.top !== window.self) return

    const bar = new FloatingTranslateBar({
      onTranslate: targetLanguage => {
        void translator.start(targetLanguage)
      },
      onRetranslate: targetLanguage => {
        void translator.start(targetLanguage, { force: true })
      },
      onToggleOriginal: () => {
        void getSettings().then(settings => translator.toggle(settings.targetLanguage))
      },
      onChangeTargetLanguage: targetLanguage => {
        void translator.start(targetLanguage)
      },
      onNeverTranslateLanguage: languageCode => {
        const normalized = normalizeLangCode(languageCode)
        if (normalized === 'und') return
        void updateSettings(current => {
          const exists = current.neverTranslateLanguages.some(
            code => normalizeLangCode(code).toLowerCase() === normalized.toLowerCase()
          )
          if (exists) return current
          return {
            ...current,
            neverTranslateLanguages: [...current.neverTranslateLanguages, normalized]
          }
        })
      },
      onDismiss: () => {
        // User dismissed the floating bar; keep page as-is
      }
    })

    const translator = new PageTranslator(state => {
      bar.update(state)
    })

    // Initialize auto-detection & floating prompt
    void (async () => {
      const [settings, detected] = await Promise.all([getSettings(), detectPageLanguage()])
      translator.setDetectedLanguage(detected, settings.targetLanguage)

      const targetNormalized = normalizeLangCode(settings.targetLanguage)
      const isNeverTranslated = settings.neverTranslateLanguages.some(
        code => normalizeLangCode(code).toLowerCase() === detected.toLowerCase()
      )
      if (
        settings.autoDetectPrompt &&
        detected !== 'und' &&
        !isNeverTranslated &&
        detected.toLowerCase() !== targetNormalized.toLowerCase()
      ) {
        bar.show(translator.getState())
      }
    })()

    browser.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
      const cmd = message as ContentScriptCommand | undefined
      if (!cmd || typeof cmd !== 'object' || !('type' in cmd)) return false

      if (cmd.type === 'GET_PAGE_STATE') {
        sendResponse({ ok: true, state: translator.getState() })
        return false
      }

      if (cmd.type === 'START_TRANSLATION') {
        void (async () => {
          const settings = await getSettings()
          const target = cmd.targetLanguage || settings.targetLanguage
          bar.show(translator.getState(), true)
          await translator.start(target, { force: cmd.force })
          sendResponse({ ok: true, state: translator.getState() })
        })()
        return true
      }

      if (cmd.type === 'TOGGLE_ORIGINAL') {
        void (async () => {
          const settings = await getSettings()
          bar.show(translator.getState(), true)
          await translator.toggle(settings.targetLanguage)
          sendResponse({ ok: true, state: translator.getState() })
        })()
        return true
      }

      if (cmd.type === 'RETRANSLATE_PAGE') {
        void (async () => {
          const settings = await getSettings()
          const target = cmd.targetLanguage || settings.targetLanguage
          bar.show(translator.getState(), true)
          await translator.start(target, { force: true })
          sendResponse({ ok: true, state: translator.getState() })
        })()
        return true
      }

      if (cmd.type === 'STOP_TRANSLATION') {
        translator.stop()
        bar.hide()
        sendResponse({ ok: true, state: translator.getState() })
        return false
      }

      return false
    })
  }
})
