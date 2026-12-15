import { FLOATING_BAR_HOST_ID } from '#lib/dom-translator.ts'
import { getLanguageName, LANGUAGES } from '#lib/languages.ts'
import type { PageTranslationState } from '#lib/types.ts'

export interface FloatingBarCallbacks {
  onTranslate: (targetLanguage: string) => void
  onRetranslate: (targetLanguage: string) => void
  onToggleOriginal: () => void
  onChangeTargetLanguage: (targetLanguage: string) => void
  onNeverTranslateLanguage: (languageCode: string) => void
  onDismiss: () => void
}

const SVG_NS = 'http://www.w3.org/2000/svg'

function createStrokeIcon(paths: string[], size = 13): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('width', String(size))
  svg.setAttribute('height', String(size))
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '2')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  svg.setAttribute('aria-hidden', 'true')
  for (const d of paths) {
    const path = document.createElementNS(SVG_NS, 'path')
    path.setAttribute('d', d)
    svg.appendChild(path)
  }
  return svg
}

function createStickerIcon(size = 18): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('width', String(size))
  svg.setAttribute('height', String(size))
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  svg.innerHTML =
    '<g fill="none" stroke-linecap="round" stroke-linejoin="round">' +
    '<path fill="#fff" stroke="#1d1530" stroke-opacity=".28" stroke-width=".4" d="M8 1.4q-1.3 0-1.7.3t-.8.8q-.4.6-.6.8q-.1.1-.4.2t-1 .2q-.8.2-1.1.4q-.4.2-.7.4q-.3.3-.3 2.1T2.1 9q.6.5.8.7q.1.2.2.5q0 .3-.1.7q-.1.5-.6.9q-.5.5-.7.9q-.3.4-.3 1.5q0 1 .2 1.4q.2.3.7.7q.5.5 1.1.6q.6.2 1 .2q.3 0 .9-.2q.5-.1 1.7-.6q1.2-.4 1.5-.4q.3.1.7.2q.4.2.7.5q.2.2.3.5t0 1.1q-.1.9 0 1.6q.1.6.5 1.1q.4.6 1 .9q.5.3.9.3q.4.1.9 0t.9-.3q.3-.2.8-.6q.4-.4.8-.5q.3-.1.7 0q.3.1.9.5q.6.5 1.1.7t1.1.2t1.1-.3q.5-.2.8-.5t.6-.7q.2-.4.2-1.3q.1-.9-1.8-5.5q-1.9-4.7-2.1-4.9q-.3-.3-.6-.5q-.2-.2-.6-.3q-.4-.2-.8-.2q-.5-.1-.8-.3l-.4-.4q-.2-.3-.3-.8q-.1-.6-.2-.9t-.4-.6q-.2-.3-.5-.5q-.2-.3-.7-.5q-.4-.2-1-.2q-.6-.1-.9-.2q-.2 0-.4-.2t-.6-.7q-.3-.6-.7-.9T8 1.4"/>' +
    '<path stroke="#1d1530" stroke-width="3.1" d="M3.77 6.61h8.4m-4.2-2.52v2.52m2.94 0c-.42 4.2-2.94 6.72-6.72 7.56m.84-7.56c.84 3.99 3.36 6.3 6.3 7.14m1.68 5.46l3.36-8.4l3.36 8.4m-5.46-2.94h4.2"/>' +
    '<path stroke="#a98bff" stroke-width="2" d="M3.77 6.61h8.4m-4.2-2.52v2.52m2.94 0c-.42 4.2-2.94 6.72-6.72 7.56m.84-7.56c.84 3.99 3.36 6.3 6.3 7.14m1.68 5.46l3.36-8.4l3.36 8.4m-5.46-2.94h4.2"/>' +
    '<path fill="#ff9563" d="M15.55.58q.37 1.48 1.85 1.85q-1.48.37-1.85 1.85q-.37-1.48-1.85-1.85q1.48-.37 1.85-1.85"/>' +
    '</g>'
  return svg
}

const ICON_REFRESH = [
  'M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8',
  'M21 3v5h-5',
  'M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16',
  'M3 21v-5h5'
]
const ICON_CLOSE = ['M18 6 6 18', 'm6 6 12 12']
const ICON_CHEVRON = ['m6 9 6 6 6-6']
const ICON_MORE = ['M12 12h.01', 'M19 12h.01', 'M5 12h.01']

const BAR_STYLES = `
:host {
  all: initial;
  direction: ltr;
  position: fixed;
  top: 12px;
  right: 14px;
  z-index: 2147483647;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif;
  color-scheme: light dark;
  --ease-out: cubic-bezier(0.23, 1, 0.32, 1);
  --bg: rgba(255, 255, 255, 0.9);
  --bg-muted: rgba(29, 21, 48, 0.055);
  --bg-hover: rgba(29, 21, 48, 0.095);
  --ink: #1d1530;
  --ink-secondary: #5e5573;
  --ink-muted: #8b829e;
  --ring: rgba(29, 21, 48, 0.11);
  --accent: #7454d8;
  --accent-hover: #6242c6;
  --accent-fg: #ffffff;
  --err-bg: rgba(201, 55, 72, 0.09);
  --err-fg: #c93748;
  --shadow: 0 8px 24px -4px rgba(29, 21, 48, 0.14), 0 2px 6px -1px rgba(29, 21, 48, 0.06), 0 0 0 1px var(--ring);
}

@media (prefers-color-scheme: dark) {
  :host {
    --bg: rgba(22, 19, 29, 0.9);
    --bg-muted: rgba(235, 229, 255, 0.08);
    --bg-hover: rgba(235, 229, 255, 0.13);
    --ink: #f3effa;
    --ink-secondary: #a89ec0;
    --ink-muted: #766d8c;
    --ring: rgba(235, 229, 255, 0.13);
    --accent: #a98bff;
    --accent-hover: #baa2ff;
    --accent-fg: #161124;
    --err-bg: rgba(255, 133, 147, 0.14);
    --err-fg: #ff98a4;
    --shadow: 0 12px 32px -4px rgba(0, 0, 0, 0.52), 0 2px 8px rgba(0, 0, 0, 0.3), 0 0 0 1px var(--ring);
  }
}

.ot-wrap {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
  transform-origin: top right;
  opacity: 1;
  transform: scale(1) translateY(0);
  transition:
    transform 200ms var(--ease-out),
    opacity 160ms var(--ease-out);

  @starting-style {
    opacity: 0;
    transform: scale(0.96) translateY(-5px);
  }
}

.ot-wrap.is-leaving {
  opacity: 0;
  transform: scale(0.96) translateY(-4px);
  transition-duration: 140ms;
}

.ot-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 38px;
  padding: 0 7px 0 9px;
  border-radius: 999px;
  background: var(--bg);
  color: var(--ink);
  box-shadow: var(--shadow);
  backdrop-filter: blur(18px) saturate(180%);
  -webkit-backdrop-filter: blur(18px) saturate(180%);
  font-size: 12.5px;
  -webkit-font-smoothing: antialiased;
}

.ot-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.ot-spinner {
  width: 14px;
  height: 14px;
  border-radius: 999px;
  border: 1.75px solid var(--bg-hover);
  border-top-color: var(--accent);
  animation: ot-spin 650ms linear infinite;
}

@keyframes ot-spin {
  to { transform: rotate(360deg); }
}

.ot-label {
  font-size: 12px;
  color: var(--ink-secondary);
  white-space: nowrap;
  padding: 0 2px;
}

.ot-count {
  font-family: ui-monospace, "SF Mono", Menlo, monospace;
  font-size: 11px;
  color: var(--ink-secondary);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  padding: 0 3px;
}

.ot-select-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
}

.ot-select {
  appearance: none;
  height: 26px;
  padding: 0 20px 0 8px;
  border: none;
  border-radius: 999px;
  background: var(--bg-muted);
  color: var(--ink);
  font-size: 12px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  outline: none;
  field-sizing: content;
  max-width: 190px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  transition: background-color 130ms var(--ease-out);
}

@media (hover: hover) and (pointer: fine) {
  .ot-select:hover {
    background: var(--bg-hover);
  }
}

.ot-select option {
  background: #ffffff;
  color: #1d1530;
}

@media (prefers-color-scheme: dark) {
  .ot-select option {
    background: #1c1826;
    color: #f3effa;
  }
}

.ot-chevron {
  position: absolute;
  right: 6px;
  pointer-events: none;
  color: var(--ink-muted);
  display: inline-flex;
}

.ot-btn {
  appearance: none;
  border: none;
  height: 26px;
  padding: 0 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition:
    transform 130ms var(--ease-out),
    background-color 130ms var(--ease-out),
    color 130ms var(--ease-out);
}

.ot-btn:active {
  transform: scale(0.96);
}

.ot-btn-primary {
  background: var(--accent);
  color: var(--accent-fg);
}

@media (hover: hover) and (pointer: fine) {
  .ot-btn-primary:hover {
    background: var(--accent-hover);
  }
}

.ot-btn-secondary {
  background: var(--bg-muted);
  color: var(--ink);
}

@media (hover: hover) and (pointer: fine) {
  .ot-btn-secondary:hover {
    background: var(--bg-hover);
  }
}

.ot-icon-btn {
  appearance: none;
  border: none;
  background: transparent;
  color: var(--ink-muted);
  width: 24px;
  height: 24px;
  border-radius: 999px;
  padding: 0;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  transition:
    transform 130ms var(--ease-out),
    background-color 130ms var(--ease-out),
    color 130ms var(--ease-out);
}

.ot-icon-btn:active {
  transform: scale(0.93);
}

@media (hover: hover) and (pointer: fine) {
  .ot-icon-btn:hover {
    background: var(--bg-muted);
    color: var(--ink);
  }
}

.ot-err {
  max-width: 320px;
  padding: 6px 10px;
  border-radius: 9px;
  background: var(--bg);
  color: var(--err-fg);
  box-shadow: var(--shadow);
  backdrop-filter: blur(18px);
  font-size: 11.5px;
  line-height: 1.35;
  word-break: break-word;
}

.ot-menu {
  padding: 4px;
  border-radius: 10px;
  background: var(--bg);
  box-shadow: var(--shadow);
  backdrop-filter: blur(18px) saturate(180%);
  -webkit-backdrop-filter: blur(18px) saturate(180%);
  transform-origin: top right;
  opacity: 1;
  transform: scale(1) translateY(0);
  transition:
    transform 160ms var(--ease-out),
    opacity 140ms var(--ease-out);

  @starting-style {
    opacity: 0;
    transform: scale(0.96) translateY(-4px);
  }
}

.ot-menu-item {
  appearance: none;
  border: none;
  background: transparent;
  color: var(--ink);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  padding: 6px 10px;
  border-radius: 7px;
  cursor: pointer;
  white-space: nowrap;
  display: flex;
  align-items: center;
  width: 100%;
  text-align: left;
  transition:
    background-color 120ms var(--ease-out),
    transform 120ms var(--ease-out);
}

.ot-menu-item:active {
  transform: scale(0.98);
}

@media (hover: hover) and (pointer: fine) {
  .ot-menu-item:hover {
    background: var(--bg-muted);
  }
}

@media (prefers-reduced-motion: reduce) {
  .ot-wrap,
  .ot-btn,
  .ot-icon-btn,
  .ot-spinner {
    animation-duration: 0.01ms !important;
    transition-duration: 0.01ms !important;
  }
}
`

export class FloatingTranslateBar {
  private host: HTMLDivElement | null = null
  private container: HTMLDivElement | null = null
  private visible = false
  private dismissed = false
  private menuOpen = false
  private lastState: PageTranslationState | null = null
  private readonly callbacks: FloatingBarCallbacks

  constructor(callbacks: FloatingBarCallbacks) {
    this.callbacks = callbacks
  }

  public isDismissed(): boolean {
    return this.dismissed
  }

  public show(state: PageTranslationState, force = false): void {
    if (this.dismissed && !force) return
    if (force) this.dismissed = false
    this.visible = true
    this.lastState = state
    this.ensureMounted()
    this.render(state)
  }

  public update(state: PageTranslationState): void {
    this.lastState = state
    if (!this.visible) return
    this.render(state)
  }

  public hide(): void {
    this.visible = false
    this.menuOpen = false
    const currentHost = this.host
    const wrap = this.container?.firstElementChild
    if (wrap && currentHost) {
      wrap.classList.add('is-leaving')
      window.setTimeout(() => {
        if (!this.visible && currentHost.isConnected) {
          currentHost.remove()
          if (this.host === currentHost) {
            this.host = null
            this.container = null
          }
        }
      }, 150)
      return
    }
    if (currentHost) {
      currentHost.remove()
      this.host = null
      this.container = null
    }
  }

  private ensureMounted(): void {
    if (this.host && this.host.isConnected) return
    const host = document.createElement('div')
    host.id = FLOATING_BAR_HOST_ID
    const shadow = host.attachShadow({ mode: 'open' })

    const style = document.createElement('style')
    style.textContent = BAR_STYLES
    shadow.appendChild(style)

    const container = document.createElement('div')
    shadow.appendChild(container)

    document.documentElement.appendChild(host)
    this.host = host
    this.container = container
  }

  private render(state: PageTranslationState): void {
    if (!this.container) return
    this.container.replaceChildren()

    const wrap = document.createElement('div')
    wrap.className = 'ot-wrap'

    const pill = document.createElement('div')
    pill.className = 'ot-pill'

    // Icon or spinner
    const iconSlot = document.createElement('span')
    iconSlot.className = 'ot-icon'
    if (state.status === 'translating') {
      const spinner = document.createElement('span')
      spinner.className = 'ot-spinner'
      iconSlot.appendChild(spinner)
    } else {
      iconSlot.appendChild(createStickerIcon(18))
    }
    pill.appendChild(iconSlot)

    // Source label (when idle) or live counter (when translating)
    if (state.status === 'idle' && state.detectedLanguage && state.detectedLanguage !== 'und') {
      const src = document.createElement('span')
      src.className = 'ot-label'
      src.textContent = `${getLanguageName(state.detectedLanguage)} →`
      pill.appendChild(src)
    } else if (state.status === 'translating') {
      const count = document.createElement('span')
      count.className = 'ot-count'
      count.textContent =
        state.totalCount > 0 ? `${state.translatedCount}/${state.totalCount}` : '…'
      pill.appendChild(count)
    }

    // Compact target language selector
    const selectWrap = document.createElement('div')
    selectWrap.className = 'ot-select-wrap'

    const select = document.createElement('select')
    select.className = 'ot-select'
    select.setAttribute('aria-label', 'Target language')
    for (const lang of LANGUAGES) {
      const opt = document.createElement('option')
      opt.value = lang.code
      opt.textContent = lang.name
      if (lang.code === state.targetLanguage) {
        opt.selected = true
      }
      select.appendChild(opt)
    }
    select.addEventListener('change', () => {
      const nextLang = select.value
      if (this.lastState && this.lastState.status !== 'idle') {
        this.callbacks.onChangeTargetLanguage(nextLang)
      } else if (this.lastState) {
        this.lastState = { ...this.lastState, targetLanguage: nextLang }
      }
    })

    const chevron = document.createElement('span')
    chevron.className = 'ot-chevron'
    chevron.appendChild(createStrokeIcon(ICON_CHEVRON, 11))
    selectWrap.append(select, chevron)
    pill.appendChild(selectWrap)

    // Primary toggle/translate button
    const actionBtn = document.createElement('button')
    actionBtn.type = 'button'
    actionBtn.className = 'ot-btn'

    if (state.status === 'translated' || state.status === 'translating') {
      actionBtn.classList.add('ot-btn-secondary')
      actionBtn.textContent = 'Original'
      actionBtn.addEventListener('click', () => this.callbacks.onToggleOriginal())
    } else if (state.status === 'original') {
      actionBtn.classList.add('ot-btn-primary')
      actionBtn.textContent = 'Translated'
      actionBtn.addEventListener('click', () => this.callbacks.onToggleOriginal())
    } else {
      actionBtn.classList.add('ot-btn-primary')
      actionBtn.textContent = state.status === 'error' ? 'Retry' : 'Translate'
      actionBtn.addEventListener('click', () => this.callbacks.onTranslate(select.value))
    }
    pill.appendChild(actionBtn)

    // Re-translate button when already translated / original
    if (state.status === 'translated' || state.status === 'original') {
      const retranslateBtn = document.createElement('button')
      retranslateBtn.type = 'button'
      retranslateBtn.className = 'ot-icon-btn'
      retranslateBtn.title = 'Re-translate'
      retranslateBtn.setAttribute('aria-label', 'Re-translate')
      retranslateBtn.appendChild(createStrokeIcon(ICON_REFRESH, 12))
      retranslateBtn.addEventListener('click', () => this.callbacks.onRetranslate(select.value))
      pill.appendChild(retranslateBtn)
    }

    // More menu (e.g. "Never translate <Language>")
    const hasDetected = Boolean(state.detectedLanguage && state.detectedLanguage !== 'und')
    if (hasDetected) {
      const moreBtn = document.createElement('button')
      moreBtn.type = 'button'
      moreBtn.className = 'ot-icon-btn'
      moreBtn.title = 'More options'
      moreBtn.setAttribute('aria-label', 'More options')
      moreBtn.setAttribute('aria-expanded', String(this.menuOpen))
      moreBtn.appendChild(createStrokeIcon(ICON_MORE, 13))
      moreBtn.addEventListener('click', () => {
        this.menuOpen = !this.menuOpen
        this.render(state)
      })
      pill.appendChild(moreBtn)
    }

    // Close button
    const closeBtn = document.createElement('button')
    closeBtn.type = 'button'
    closeBtn.className = 'ot-icon-btn'
    closeBtn.title = 'Dismiss'
    closeBtn.setAttribute('aria-label', 'Dismiss')
    closeBtn.appendChild(createStrokeIcon(ICON_CLOSE, 12))
    closeBtn.addEventListener('click', () => {
      this.dismissed = true
      this.hide()
      this.callbacks.onDismiss()
    })
    pill.appendChild(closeBtn)

    wrap.appendChild(pill)

    if (this.menuOpen && hasDetected) {
      const menu = document.createElement('div')
      menu.className = 'ot-menu'
      menu.setAttribute('role', 'menu')

      const neverItem = document.createElement('button')
      neverItem.type = 'button'
      neverItem.className = 'ot-menu-item'
      neverItem.setAttribute('role', 'menuitem')
      neverItem.textContent = `Never translate ${getLanguageName(state.detectedLanguage)}`
      neverItem.addEventListener('click', () => {
        this.dismissed = true
        this.hide()
        this.callbacks.onNeverTranslateLanguage(state.detectedLanguage)
      })

      menu.appendChild(neverItem)
      wrap.appendChild(menu)
    }

    if (state.status === 'error' && state.error) {
      const errBox = document.createElement('div')
      errBox.className = 'ot-err'
      errBox.textContent = state.error
      wrap.appendChild(errBox)
    }

    this.container.appendChild(wrap)
  }
}
