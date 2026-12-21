import { handleRequest } from './app'
import { handlePreviewProbe } from './preview-probe'
import type { LocationEnv } from './routes/locations'
import type { WeatherEnv } from './routes/weather'

export { GeoapifyBudget } from './geoapify-budget-object'

export default {
  async fetch(request, env) {
    return await handlePreviewProbe(request) ?? handleRequest(request, env.ASSETS, env)
  },
} satisfies ExportedHandler<Cloudflare.Env & LocationEnv & WeatherEnv>

