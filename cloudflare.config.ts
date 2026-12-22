import { bindings, defineConfig, exports } from 'cf/config'

export default defineConfig(({ mode }) => ({
  worker: {
    name: mode === 'preview' ? 'city-weather-explorer-preview' : 'city-weather-explorer',
    entrypoint: mode === 'preview' ? './worker/preview.ts' : './worker/index.ts',
    compatibilityDate: '2026-12-18',
    ...(mode === 'preview' ? { workersDev: true } : {}),
    exports: { GeoapifyBudget: exports.durableObject({ storage: 'sqlite' }) },
    env: {
      ASSETS: bindings.assets(),
      // Live preview validated with its shared budget and runtime secrets.
      // Keep the default/production build disabled until its release validation.
      UPSTREAM_LOOKUPS_ENABLED: bindings.text(mode === 'preview' ? 'true' : 'false'),
      WEATHER_LOOKUPS_ENABLED: bindings.text(mode === 'preview' ? 'true' : 'false'),
      NEARBY_LOOKUPS_ENABLED: bindings.text(mode === 'preview' ? 'true' : 'false'),
      ATTRACTIONS_LOOKUPS_ENABLED: bindings.text(mode === 'preview' ? 'true' : 'false'),
      // Intentionally share the deployed preview namespace across both builds.
      // Do not use per-preview ctx.exports: that would create independent budgets.
      GEOAPIFY_BUDGET: bindings.durableObject({ worker: 'city-weather-explorer-preview', exportName: 'GeoapifyBudget' }),
      // A separate fixed-name instance of the deployed coordinator, with weather-only counters.
      WEATHER_BUDGET: bindings.durableObject({ worker: 'city-weather-explorer-preview', exportName: 'GeoapifyBudget' }),
      // Separate approximate counters per environment, not an account-wide Geoapify quota.
      LOCATION_RATE_LIMITER: bindings.rateLimit({
        namespace: mode === 'preview' ? '31010010' : '31010011',
        // Initial dashboard: up to nine incoming requests; each city switch up
        // to seven more. Outbound daily caps/pacing remain independently enforced.
        simple: { limit: 30, period: 60 },
      }),
    },
    assets: {
      notFoundHandling: 'single-page-application',
      runWorkerFirst: ['/api', '/api/*'],
    },
    observability: { enabled: false },
  },
}))

