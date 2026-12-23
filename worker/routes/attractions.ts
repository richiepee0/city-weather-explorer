import { attractionsRequestSchema, attractionsDataSchema, ATTRACTION_RADIUS_METERS, attractionPhotoRequestSchema, attractionPhotoResponseSchema } from '../../shared/contracts/attractions'
import { ApiFault, faultResponse, privateHeaders, readLimitedJson } from '../http'
import { checkClientBudget } from '../security/client-budget'
import { hasSigningSecret, LocationReferences } from '../security/location-references'
import { GEOAPIFY_BUDGET_NAME } from '../providers/geoapify-budget'
import type { LocationEnv } from './locations'

export interface AttractionsEnv extends Pick<LocationEnv, 'LOCATION_SIGNING_SECRET' | 'LOCATION_RATE_LIMITER' | 'GEOAPIFY_BUDGET'> {
  ATTRACTIONS_LOOKUPS_ENABLED?: string
}
export async function handleAttractions(request: Request, env: AttractionsEnv): Promise<Response | null> {
  const url = new URL(request.url)
  if (!['/api/attractions', '/api/attractions/photo'].includes(url.pathname)) return null
  const photo = url.pathname === '/api/attractions/photo'
  const requestId = crypto.randomUUID()
  try {
    if (request.method !== 'POST') return Response.json({ error: { code: 'METHOD_NOT_ALLOWED', message: 'Use POST.', requestId } },
      { status: 405, headers: { ...privateHeaders, Allow: 'POST' } })
    if (url.search) throw new ApiFault(400, 'INVALID_INPUT', 'Send location data in the JSON body.')
    if (request.headers.get('Sec-Fetch-Site') === 'cross-site' || (request.headers.has('Origin') && request.headers.get('Origin') !== url.origin)) {
      throw new ApiFault(403, 'ORIGIN_NOT_ALLOWED', 'Use this application to discover places.')
    }
    if (!/^application\/json(?:;|$)/iu.test(request.headers.get('Content-Type') ?? '')) throw new ApiFault(415, 'UNSUPPORTED_MEDIA_TYPE', 'Send a JSON request.')
    let body: unknown
    try { body = await readLimitedJson(request.body, 8192, 2000, new ApiFault(413, 'PAYLOAD_TOO_LARGE', 'The request is too large.'), new ApiFault(408, 'REQUEST_TIMEOUT', 'The request took too long.')) }
    catch (error) { if (error instanceof ApiFault) throw error; throw new ApiFault(400, 'INVALID_INPUT', 'Send valid JSON.') }
    const input = (photo ? attractionPhotoRequestSchema : attractionsRequestSchema).safeParse(body)
    if (!input.success) throw new ApiFault(400, 'INVALID_INPUT', 'Select a valid location.')
    if (env.ATTRACTIONS_LOOKUPS_ENABLED !== 'true') throw new ApiFault(503, 'SERVICE_UNAVAILABLE', 'Attraction discovery is not enabled yet.')
    if (!hasSigningSecret(env.LOCATION_SIGNING_SECRET) || !env.GEOAPIFY_BUDGET) throw new ApiFault(503, 'SERVICE_UNAVAILABLE', 'Attraction services are not configured.')
    const origin = await new LocationReferences(env.LOCATION_SIGNING_SECRET).verify(input.data.descriptor, 'origin')
    await checkClientBudget(request, env, env.LOCATION_SIGNING_SECRET, 'Attraction')
    const service = env.GEOAPIFY_BUDGET.getByName(GEOAPIFY_BUDGET_NAME)
    if (photo) {
      if (!service.attractionPhoto || !('placeId' in input.data)) throw new ApiFault(503, 'SERVICE_UNAVAILABLE', 'Venue photo services are not configured.')
      const reply = await service.attractionPhoto(origin.place.coordinates, input.data.placeId)
      if (!reply.ok) throw new ApiFault(reply.status, reply.code, reply.message, reply.retryAfterSeconds)
      const result = attractionPhotoResponseSchema.safeParse(reply.result)
      if (!result.success) throw new ApiFault(502, 'PROVIDER_INVALID_RESPONSE', 'Venue photo data could not be read.')
      return Response.json(result.data, { headers: privateHeaders })
    }
    if (!service.attractions) throw new ApiFault(503, 'SERVICE_UNAVAILABLE', 'Attraction services are not configured.')
    const reply = 'category' in input.data && input.data.category ? await service.attractions(origin.place.coordinates, input.data.category) : await service.attractions(origin.place.coordinates)
    if (!reply.ok) throw new ApiFault(reply.status, reply.code, reply.message, reply.retryAfterSeconds)
    const parsed = attractionsDataSchema.safeParse(reply.result)
    if (!parsed.success) throw new ApiFault(502, 'PROVIDER_INVALID_RESPONSE', 'Attraction data could not be read.')
    const data = parsed.data
    return Response.json({ places: data.places, meta: { requestId, retrievedAt: data.retrievedAt, partial: data.partial,
      coverageLimited: true, radiusMeters: ATTRACTION_RADIUS_METERS, unavailable: data.unavailable, reasons: data.reasons,
      source: { name: 'Geoapify', url: 'https://www.geoapify.com/', attribution: 'Powered by Geoapify | © OpenStreetMap contributors' },
      ...(data.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: data.retryAfterSeconds }) } }, { headers: privateHeaders })
  } catch (error) { return faultResponse(error, requestId) }
}
