import { resolve } from 'node:path'
import { defineConfig } from 'wxt'

// See https://wxt.dev/api/reference/wxt/interfaces/inlineconfig.html
export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  alias: {
    '#assets': resolve('assets'),
    '#entrypoints': resolve('entrypoints'),
    '#lib': resolve('lib')
  },
  hooks: {
    'build:publicAssets': (_wxt, assets) => {
      const ortFiles = [
        'ort-wasm-simd-threaded.asyncify.mjs',
        'ort-wasm-simd-threaded.asyncify.wasm'
      ]
      for (const file of ortFiles) {
        assets.push({
          absoluteSrc: resolve('node_modules/onnxruntime-web/dist', file),
          relativeDest: `ort/${file}`
        })
      }
    }
  },
  manifest: ({ browser }) => ({
    name: 'OpenTranslate',
    description:
      'Translate web pages in-place using BYOK LLMs, downloadable in-browser models, or Chrome built-in translation.',
    permissions:
      browser === 'firefox'
        ? ['storage', 'contextMenus', 'tabs', 'activeTab', 'scripting']
        : ['storage', 'contextMenus', 'tabs', 'activeTab', 'scripting', 'offscreen'],
    host_permissions: ['<all_urls>'],
    content_security_policy: {
      extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self';"
    },
    commands: {
      'toggle-translate': {
        suggested_key: {
          default: 'Alt+Shift+T',
          mac: 'Alt+Shift+T'
        },
        description: 'Translate current page or toggle original text'
      }
    },
    ...(browser === 'firefox'
      ? {
          browser_specific_settings: {
            gecko: {
              id: 'open-translate@o-az.dev',
              data_collection_permissions: {
                required: ['none']
              }
            }
          }
        }
      : {})
  })
})
