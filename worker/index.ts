import { handleRequest } from './app'

export default {
  fetch(request, env) {
    return handleRequest(request, env.ASSETS)
  },
} satisfies ExportedHandler<Cloudflare.Env>
