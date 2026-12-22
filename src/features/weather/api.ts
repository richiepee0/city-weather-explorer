import { weatherResponseSchema, type WeatherResponse } from '../../../shared/contracts/weather'
import { locationResolveResponseSchema, type LocationResolveResponse } from '../../../shared/contracts/location'
import { weatherRequests } from './request-queue'

export class WeatherError extends Error {
  readonly code: string
  readonly retryAt: number
  constructor(message: string, code: string, retryAt = 0) { super(message); this.code = code; this.retryAt = retryAt }
}
export async function post(path: string, body: unknown, signal: AbortSignal, fallback = 'Weather could not be loaded. Please retry.') {
  const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal })
  const payload = await response.json().catch(() => null) as { error?: { code?: string; message?: string; retryAfterSeconds?: number } } | null
  if (!response.ok) {
    const raw = payload?.error?.retryAfterSeconds ?? Number(response.headers.get('Retry-After') ?? 0)
    const seconds = Number.isFinite(raw) ? Math.min(86400, Math.max(0, raw)) : 0
    throw new WeatherError(payload?.error?.message ?? fallback, payload?.error?.code ?? 'SERVICE_UNAVAILABLE', Date.now() + seconds * 1000)
  }
  return payload as unknown
}
export function weatherIdentity(selection: LocationResolveResponse) {
  const { kind, place } = selection.location
  // Memory-only key: no descriptor or coordinates enter a URL or storage.
  return `${kind}:${place.countryCode}:${place.state}:${place.city.toLowerCase()}:${kind === 'zip' ? place.postcode : ''}:${place.coordinates.lat}:${place.coordinates.lon}:${place.timeZone}`
}
export async function loadWeather(selection: LocationResolveResponse, signal: AbortSignal,
  scope: 'full' | 'current' = 'full'): Promise<{ weather: WeatherResponse; selection: LocationResolveResponse }> {
  let current = selection
  const request = () => weatherRequests.run(scope, signal, () => post('/api/weather', { descriptor: current.descriptor, scope,
    ...(scope === 'full' ? { hourlyFeelsLike: true } : {}) }, signal))
  let payload: unknown
  try { payload = await request() }
  catch (error) {
    if (!(error instanceof WeatherError) || error.code !== 'LOCATION_EXPIRED') throw error
    // One renewal per query attempt; it uses the existing signed origin, never GPS.
    current = locationResolveResponseSchema.parse(await post('/api/locations/resolve', { source: 'renewal', descriptor: current.descriptor }, signal))
    if (weatherIdentity(current) !== weatherIdentity(selection)) throw new WeatherError('The location changed. Please search again.', 'LOCATION_RENEWAL_FAILED')
    payload = await request()
  }
  try { return { weather: weatherResponseSchema.parse(payload), selection: current } }
  catch { throw new WeatherError('Weather data could not be read. Please retry.', 'PROVIDER_INVALID_RESPONSE') }
}
