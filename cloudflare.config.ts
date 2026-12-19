import { bindings, defineConfig } from 'cf/config'

export default defineConfig(({ mode }) => ({
  worker: {
    name: mode === 'preview' ? 'city-weather-explorer-preview' : 'city-weather-explorer',
    entrypoint: mode === 'preview' ? './worker/preview.ts' : './worker/index.ts',
    compatibilityDate: '2026-12-18',
    ...(mode === 'preview' ? { workersDev: true } : {}),
    env: {
      ASSETS: bindings.assets(),
      // Keep provider traffic disabled until runtime/quota gates and secrets are configured.
      UPSTREAM_LOOKUPS_ENABLED: bindings.text('false'),
      // Separate approximate counters per environment, not an account-wide Geoapify quota.
      LOCATION_RATE_LIMITER: bindings.rateLimit({
        namespace: mode === 'preview' ? '31010010' : '31010011',
        simple: { limit: 10, period: 60 },
      }),
    },
    assets: {
      notFoundHandling: 'single-page-application',
      runWorkerFirst: ['/api', '/api/*'],
    },
    observability: { enabled: false },
  },
}))
