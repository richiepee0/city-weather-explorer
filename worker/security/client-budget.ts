import { ApiFault } from '../http'

type ClientBudgetEnv = { LOCATION_RATE_LIMITER?: { limit(input: { key: string }): Promise<{ success: boolean }> } }
export async function checkClientBudget(request: Request, env: ClientBudgetEnv, secret: string, label = 'Location') {
  if (!env.LOCATION_RATE_LIMITER) throw new ApiFault(503, 'SERVICE_UNAVAILABLE', `${label} request limits are not configured.`)
  // Shared incoming allowance across location and weather. No raw IP is stored/logged.
  const client = request.headers.get('CF-Connecting-IP') ?? 'local-development'
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const bucket = Math.floor(Date.now() / 60_000)
  const digest = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`location-budget:${bucket}:${client}`))
  const identifier = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
  if (!(await env.LOCATION_RATE_LIMITER.limit({ key: identifier })).success) {
    throw new ApiFault(429, 'RATE_LIMITED', `Too many ${label.toLowerCase()} requests. Please wait before retrying.`, 60)
  }
}
