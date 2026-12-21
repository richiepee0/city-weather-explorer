import { locationSearchRequestSchema, locationResolveRequestSchema, type LocationOrigin } from '../../shared/contracts/location'
import { ApiFault, faultResponse, privateHeaders, readLimitedJson } from '../http'
import { SharedGeoapify, type BudgetNamespace } from '../providers/geoapify-budget'
import { hasSigningSecret, LocationReferences } from '../security/location-references'

// Optional until the feature is enabled. Missing runtime configuration always fails closed.
export interface LocationEnv {
  GEOAPIFY_API_KEY?: string
  LOCATION_SIGNING_SECRET?: string
  UPSTREAM_LOOKUPS_ENABLED?: string
  GEOAPIFY_BUDGET?: BudgetNamespace
  LOCATION_RATE_LIMITER?: { limit(input: { key: string }): Promise<{ success: boolean }> }
}
const paths = new Set(['/api/locations/search', '/api/locations/resolve'])
function metadata(requestId: string, partial: boolean, retrievedAt: string) {
  return { requestId, retrievedAt, partial,
    source: { name: 'Geoapify', url: 'https://www.geoapify.com/', attribution: 'Powered by Geoapify | © OpenStreetMap contributors' } }
}
async function checkClientBudget(request: Request, env: LocationEnv, secret: string) {
  if (!env.LOCATION_RATE_LIMITER) throw new ApiFault(503, 'SERVICE_UNAVAILABLE', 'Location request limits are not configured.')
  // The trusted edge header is read transiently; no raw IP or body is logged or persisted.
  // Shared network users can share this coarse limit. It is not an account-wide provider cap.
  const client = request.headers.get('CF-Connecting-IP') ?? 'local-development'
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const bucket = Math.floor(Date.now() / 60_000)
  const digest = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`location-budget:${bucket}:${client}`))
  const identifier = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
  if (!(await env.LOCATION_RATE_LIMITER.limit({ key: identifier })).success) {
    throw new ApiFault(429, 'RATE_LIMITED', 'Too many location requests. Please wait before retrying.', 60)
  }
}
export async function handleLocations(request: Request, env: LocationEnv): Promise<Response | null> {
  const url = new URL(request.url)
  if (!paths.has(url.pathname)) return null
  const requestId = crypto.randomUUID()
  try {
    if (request.method !== 'POST') return Response.json({ error: { code: 'METHOD_NOT_ALLOWED', message: 'Use POST.', requestId } },
      { status: 405, headers: { ...privateHeaders, Allow: 'POST' } })
    if (url.search) throw new ApiFault(400, 'INVALID_INPUT', 'Send location data in the JSON body.')
    if (request.headers.get('Sec-Fetch-Site') === 'cross-site'
      || (request.headers.has('Origin') && request.headers.get('Origin') !== url.origin)) {
      throw new ApiFault(403, 'ORIGIN_NOT_ALLOWED', 'Use this application to make location requests.')
    }
    if (!/^application\/json(?:;|$)/iu.test(request.headers.get('Content-Type') ?? '')) {
      throw new ApiFault(415, 'UNSUPPORTED_MEDIA_TYPE', 'Send a JSON request.')
    }
    let json: unknown
    try {
      json = await readLimitedJson(request.body, 8192, 2000,
        new ApiFault(413, 'PAYLOAD_TOO_LARGE', 'The request is too large.'),
        new ApiFault(408, 'REQUEST_TIMEOUT', 'The request took too long.'))
    } catch (error) {
      if (error instanceof ApiFault) throw error
      throw new ApiFault(400, 'INVALID_INPUT', 'Send valid JSON.')
    }
    const search = url.pathname.endsWith('/search') ? locationSearchRequestSchema.safeParse(json) : null
    const resolve = search ? null : locationResolveRequestSchema.safeParse(json)
    if (search ? !search.success : !resolve?.success) throw new ApiFault(400, 'INVALID_INPUT', 'Enter a US city or five-digit ZIP, or select a valid location.')
    if (env.UPSTREAM_LOOKUPS_ENABLED !== 'true') throw new ApiFault(503, 'SERVICE_UNAVAILABLE', 'Location lookups are not enabled yet.')
    if (!env.GEOAPIFY_API_KEY || env.GEOAPIFY_API_KEY.startsWith('replace-with-') || !hasSigningSecret(env.LOCATION_SIGNING_SECRET)) {
      throw new ApiFault(503, 'SERVICE_UNAVAILABLE', 'Location services are not configured.')
    }
    await checkClientBudget(request, env, env.LOCATION_SIGNING_SECRET)
    const references = new LocationReferences(env.LOCATION_SIGNING_SECRET)
    const provider = new SharedGeoapify(env.GEOAPIFY_BUDGET)
    if (search?.success) {
      const result = await provider.search(search.data)
      const options = await Promise.all(result.places.map(async place => {
        const origin = { kind: search.data.type, place, retrievedAt: result.retrievedAt }
        return { origin, reference: (await references.issue(origin, 'option')).reference }
      }))
      return Response.json({ options, meta: metadata(requestId, result.partial, result.retrievedAt) }, { headers: privateHeaders })
    }
    if (!resolve?.success) throw new ApiFault(400, 'INVALID_INPUT', 'Select a valid location.')
    const input = resolve.data
    let origin: LocationOrigin
    let partial = false
    if (input.source === 'option') origin = await references.verify(input.optionRef, 'option')
    else {
      const previous = input.source === 'renewal' ? await references.verify(input.descriptor, 'origin', true) : null
      const coordinates = input.source === 'device' ? input.coordinates : previous!.place.coordinates
      const result = await provider.reverse(coordinates)
      partial = result.partial
      const place = result.places[0]
      if (!place) throw new ApiFault(input.source === 'renewal' ? 409 : 422,
        input.source === 'renewal' ? 'LOCATION_RENEWAL_FAILED' : 'UNSUPPORTED_LOCATION',
        'Choose a location in the 50 US states or Washington, DC.')
      if (previous && (previous.place.state !== place.state || previous.place.city.toLowerCase() !== place.city.toLowerCase())) {
        throw new ApiFault(409, 'LOCATION_RENEWAL_FAILED', 'The previous location could not be confirmed. Search again.')
      }
      origin = { kind: previous?.kind ?? 'device', retrievedAt: result.retrievedAt, place: { ...place,
        ...(previous?.kind === 'zip' ? { postcode: previous.place.postcode, label: previous.place.label } : {}), coordinates } }
    }
    const signed = await references.issue(origin, 'origin')
    return Response.json({ location: origin, descriptor: signed.reference,
      expiresAt: new Date(signed.expiresAt * 1000).toISOString(), meta: metadata(requestId, partial, origin.retrievedAt) }, { headers: privateHeaders })
  } catch (error) { return faultResponse(error, requestId) }
}

