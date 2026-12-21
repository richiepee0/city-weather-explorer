import { handleRequest } from './app'
import type { LocationEnv } from './routes/locations'
import type { WeatherEnv } from './routes/weather'

export { GeoapifyBudget } from './geoapify-budget-object'

export default {
  fetch(request, env) {
    return handleRequest(request, env.ASSETS, env)
  },
} satisfies ExportedHandler<Cloudflare.Env & LocationEnv & WeatherEnv>

