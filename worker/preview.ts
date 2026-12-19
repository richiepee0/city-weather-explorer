import { handleRequest } from './app'
import { handlePreviewProbe } from './preview-probe'

export default {
  async fetch(request, env) {
    return await handlePreviewProbe(request) ?? handleRequest(request, env.ASSETS)
  },
} satisfies ExportedHandler<Cloudflare.Env>
