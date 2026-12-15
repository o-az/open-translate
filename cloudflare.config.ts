import type { CloudflareConfig } from 'cf/config'

export default {
  worker: {
    name: 'open-translate',
    compatibilityDate: '2026-11-27',
    observability: { enabled: true }
  }
} satisfies CloudflareConfig
