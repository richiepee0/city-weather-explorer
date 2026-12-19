import { bindings, defineConfig } from 'cf/config'

export default defineConfig(({ mode }) => ({
  worker: {
    name: mode === 'preview' ? 'city-weather-explorer-preview' : 'city-weather-explorer',
    entrypoint: mode === 'preview' ? './worker/preview.ts' : './worker/index.ts',
    compatibilityDate: '2026-12-18',
    ...(mode === 'preview' ? { workersDev: true } : {}),
    env: { ASSETS: bindings.assets() },
    assets: {
      notFoundHandling: 'single-page-application',
      runWorkerFirst: ['/api', '/api/*'],
    },
    observability: { enabled: false },
  },
}))
