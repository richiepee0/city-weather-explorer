import { nearbyRequestSchema, nearbyResultSchema, NEARBY_RADIUS_METERS } from '../../shared/contracts/nearby'
import { ApiFault, faultResponse, privateHeaders, readLimitedJson } from '../http'
import { checkClientBudget } from '../security/client-budget'
import { hasSigningSecret, LocationReferences } from '../security/location-references'
import { GEOAPIFY_BUDGET_NAME } from '../providers/geoapify-budget'
import type { LocationEnv } from './locations'

export interface NearbyEnv extends Pick<LocationEnv, 'LOCATION_SIGNING_SECRET' | 'LOCATION_RATE_LIMITER' | 'GEOAPIFY_BUDGET'> {
  NEARBY_LOOKUPS_ENABLED?: string
}
export async function handleNearby(request: Request, env: NearbyEnv): Promise<Response | null> {
  const url = new URL(request.url)
  if (url.pathname !== '/api/nearby-cities') return null
  const requestId = crypto.randomUUID()
  try {
    if (request.method !== 'POST') return Response.json({ error: { code: 'METHOD_NOT_ALLOWED', message: 'Use POST.', requestId } },
      { status: 405, headers: { ...privateHeaders, Allow: 'POST' } })
    if (url.search) throw new ApiFault(400, 'INVALID_INPUT', 'Send location data in the JSON body.')
    if (request.headers.get('Sec-Fetch-Site') === 'cross-site' || (request.headers.has('Origin') && request.headers.get('Origin') !== url.origin)) {
      throw new ApiFault(403, 'ORIGIN_NOT_ALLOWED', 'Use this application to discover cities.')
    }
    if (!/^application\/json(?:;|$)/iu.test(request.headers.get('Content-Type') ?? '')) throw new ApiFault(415, 'UNSUPPORTED_MEDIA_TYPE', 'Send a JSON request.')
    let body: unknown
    try { body = await readLimitedJson(request.body, 8192, 2000, new ApiFault(413, 'PAYLOAD_TOO_LARGE', 'The request is too large.'), new ApiFault(408, 'REQUEST_TIMEOUT', 'The request took too long.')) }
    catch (error) { if (error instanceof ApiFault) throw error; throw new ApiFault(400, 'INVALID_INPUT', 'Send valid JSON.') }
    const input = nearbyRequestSchema.safeParse(body)
    if (!input.success) throw new ApiFault(400, 'INVALID_INPUT', 'Select a valid location.')
    if (env.NEARBY_LOOKUPS_ENABLED !== 'true') throw new ApiFault(503, 'SERVICE_UNAVAILABLE', 'Nearby discovery is not enabled yet.')
    if (!hasSigningSecret(env.LOCATION_SIGNING_SECRET) || !env.GEOAPIFY_BUDGET) throw new ApiFault(503, 'SERVICE_UNAVAILABLE', 'Nearby services are not configured.')
    const references = new LocationReferences(env.LOCATION_SIGNING_SECRET)
    const origin = await references.verify(input.data.descriptor, 'origin')
    await checkClientBudget(request, env, env.LOCATION_SIGNING_SECRET, 'Nearby')
    const service = env.GEOAPIFY_BUDGET.getByName(GEOAPIFY_BUDGET_NAME)
    if (!service.nearby) throw new ApiFault(503, 'SERVICE_UNAVAILABLE', 'Nearby services are not configured.')
    const reply = await service.nearby(origin.place.coordinates)
    if (!reply.ok) throw new ApiFault(reply.status, reply.code, reply.message, reply.retryAfterSeconds)
    const parsed = nearbyResultSchema.safeParse(reply.result)
    if (!parsed.success) throw new ApiFault(502, 'PROVIDER_INVALID_RESPONSE', 'Nearby-city data could not be read.')
    const result = parsed.data
    const meta = { requestId, retrievedAt: result.retrievedAt, partial: result.partial,
      source: { name: 'Geoapify' as const, url: 'https://www.geoapify.com/' as const, attribution: 'Powered by Geoapify | © OpenStreetMap contributors' as const } }
    const cities = await Promise.all(result.cities.map(async city => {
      const location = { kind: 'city' as const, place: city.place, retrievedAt: result.retrievedAt }
      const signed = await references.issue(location, 'origin')
      return { selection: { location, descriptor: signed.reference, expiresAt: new Date(signed.expiresAt * 1000).toISOString(), meta }, distanceMeters: city.distanceMeters }
    }))
    return Response.json({ cities, meta: { ...meta, coverageLimited: true, radiusMeters: NEARBY_RADIUS_METERS,
      reasons: result.reasons, ...(result.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: result.retryAfterSeconds }) } }, { headers: privateHeaders })
  } catch (error) { return faultResponse(error, requestId) }
}
