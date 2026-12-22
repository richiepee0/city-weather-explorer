import { weatherRequestSchema, weatherDataSchema } from '../../shared/contracts/weather'
import { ApiFault, faultResponse, privateHeaders, readLimitedJson } from '../http'
import { checkClientBudget } from '../security/client-budget'
import { hasSigningSecret, LocationReferences } from '../security/location-references'
import { WEATHER_BUDGET_NAME, type WeatherNamespace } from '../providers/weather-budget'
import type { LocationEnv } from './locations'

export interface WeatherEnv extends Pick<LocationEnv, 'LOCATION_SIGNING_SECRET' | 'LOCATION_RATE_LIMITER'> {
  WEATHER_LOOKUPS_ENABLED?: string
  WEATHER_BUDGET?: WeatherNamespace
}
export async function handleWeather(request: Request, env: WeatherEnv): Promise<Response | null> {
  const url = new URL(request.url)
  if (url.pathname !== '/api/weather') return null
  const requestId = crypto.randomUUID()
  try {
    if (request.method !== 'POST') return Response.json({ error: { code: 'METHOD_NOT_ALLOWED', message: 'Use POST.', requestId } },
      { status: 405, headers: { ...privateHeaders, Allow: 'POST' } })
    if (url.search) throw new ApiFault(400, 'INVALID_INPUT', 'Send location data in the JSON body.')
    if (request.headers.get('Sec-Fetch-Site') === 'cross-site'
      || (request.headers.has('Origin') && request.headers.get('Origin') !== url.origin)) throw new ApiFault(403, 'ORIGIN_NOT_ALLOWED', 'Use this application to request weather.')
    if (!/^application\/json(?:;|$)/iu.test(request.headers.get('Content-Type') ?? '')) throw new ApiFault(415, 'UNSUPPORTED_MEDIA_TYPE', 'Send a JSON request.')
    let body: unknown
    try { body = await readLimitedJson(request.body, 8192, 2000,
      new ApiFault(413, 'PAYLOAD_TOO_LARGE', 'The request is too large.'), new ApiFault(408, 'REQUEST_TIMEOUT', 'The request took too long.')) }
    catch (error) { if (error instanceof ApiFault) throw error; throw new ApiFault(400, 'INVALID_INPUT', 'Send valid JSON.') }
    const parsed = weatherRequestSchema.safeParse(body)
    if (!parsed.success) throw new ApiFault(400, 'INVALID_INPUT', 'Select a location and a valid weather scope.')
    if (env.WEATHER_LOOKUPS_ENABLED !== 'true') throw new ApiFault(503, 'SERVICE_UNAVAILABLE', 'Weather lookups are not enabled yet.')
    if (!hasSigningSecret(env.LOCATION_SIGNING_SECRET) || !env.WEATHER_BUDGET) throw new ApiFault(503, 'SERVICE_UNAVAILABLE', 'Weather services are not configured.')
    const origin = await new LocationReferences(env.LOCATION_SIGNING_SECRET).verify(parsed.data.descriptor, 'origin')
    await checkClientBudget(request, env, env.LOCATION_SIGNING_SECRET, 'Weather')
    const reply = await env.WEATHER_BUDGET.getByName(WEATHER_BUDGET_NAME).weather({ coordinates: origin.place.coordinates,
      timeZone: origin.place.timeZone, scope: parsed.data.scope, ...(parsed.data.hourlyFeelsLike ? { hourlyFeelsLike: true } : {}) })
    if (!reply.ok) throw new ApiFault(reply.status, reply.code, reply.message, reply.retryAfterSeconds)
    const result = weatherDataSchema.safeParse(reply.result)
    if (!result.success || result.data.scope !== parsed.data.scope || result.data.timeZone !== origin.place.timeZone) throw new ApiFault(502, 'PROVIDER_INVALID_RESPONSE', 'Weather data could not be read.')
    // Older clients use strict hourly schemas. Keep their response shape intact;
    // the additional measurement is explicitly negotiated by newer full clients.
    const hourly = parsed.data.hourlyFeelsLike ? result.data.hourly : result.data.hourly.map(hour => {
      const { feelsLikeC: _unused, ...legacy } = hour
      return legacy
    })
    return Response.json({ ...result.data, hourly, requestId }, { headers: privateHeaders })
  } catch (error) { return faultResponse(error, requestId) }
}
