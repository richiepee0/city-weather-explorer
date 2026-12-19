import { z } from 'zod'
import { placeSchema, stateCodeSchema, type LocationSearchRequest, type Place } from '../../shared/contracts/location'
import { ApiFault, readLimitedJson } from '../http'

const recordSchema = z.object({
  place_id: z.string().min(1).max(512), country_code: z.string(), state_code: z.string(),
  city: z.string().nullish(), name: z.string().nullish(), postcode: z.string().nullish(),
  lat: z.number(), lon: z.number(), result_type: z.string(),
  timezone: z.object({ name: z.string() }),
})
const collectionSchema = z.object({ results: z.array(z.unknown()).max(5) })
export type ProviderResult = { places: Place[]; partial: boolean; retrievedAt: string }
type Fetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

export class Geoapify {
  private readonly apiKey: string
  private readonly fetcher: Fetcher
  private readonly timeoutMs: number
  constructor(apiKey: string, fetcher: Fetcher = (input, init) => fetch(input, init), timeoutMs = 5000) {
    this.apiKey = apiKey; this.fetcher = fetcher; this.timeoutMs = timeoutMs
  }

  search(input: LocationSearchRequest) {
    const parameters: Record<string, string> = input.type === 'zip'
      ? { postcode: input.query, type: 'postcode' }
      : { text: input.query, type: 'city' }
    return this.load('search', { ...parameters, filter: 'countrycode:us', limit: '5' }, input.type, input.type === 'zip' ? input.query : undefined)
  }
  reverse(coordinates: { lat: number; lon: number }) {
    return this.load('reverse', { lat: String(coordinates.lat), lon: String(coordinates.lon), type: 'city', limit: '1' }, 'city')
  }
  private async load(route: 'search' | 'reverse', parameters: Record<string, string>, kind: 'city' | 'zip', exactZip?: string): Promise<ProviderResult> {
    // Neither the hostname nor the route can be supplied by an API caller.
    const url = new URL(`https://api.geoapify.com/v1/geocode/${route}`)
    for (const [key, value] of Object.entries({ ...parameters, format: 'json', lang: 'en', apiKey: this.apiKey })) url.searchParams.set(key, value)
    const controller = new AbortController()
    const started = Date.now()
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)
    const timeout = new ApiFault(504, 'PROVIDER_TIMEOUT', 'Location lookup took too long. Please retry.')
    try {
      // Manual mode is supported by the pinned runtime; every 3xx fails the !ok check.
      const response = await this.fetcher(url, { method: 'GET', redirect: 'manual', signal: controller.signal,
        headers: { Accept: 'application/json' } })
      if (response.status === 429) {
        const raw = response.headers.get('Retry-After')
        const seconds = raw && /^\d+$/u.test(raw) ? Number(raw) : raw ? Math.ceil((Date.parse(raw) - Date.now()) / 1000) : 60
        throw new ApiFault(429, 'RATE_LIMITED', 'Location lookup is temporarily limited. Please wait before retrying.',
          Number.isFinite(seconds) ? Math.min(3600, Math.max(1, seconds)) : 60)
      }
      if (!response.ok) throw new ApiFault(502, 'PROVIDER_UNAVAILABLE', 'Location lookup is temporarily unavailable.')
      if (!/^application\/(?:[\w.+-]+\+)?json(?:;|$)/iu.test(response.headers.get('Content-Type') ?? '')) {
        throw new ApiFault(502, 'PROVIDER_INVALID_RESPONSE', 'Location data could not be read.')
      }
      const raw = await readLimitedJson(response.body, 512 * 1024, Math.max(1, this.timeoutMs - (Date.now() - started)),
        new ApiFault(502, 'PROVIDER_INVALID_RESPONSE', 'Location data exceeded its size limit.'), timeout)
      const parsed = collectionSchema.safeParse(raw)
      if (!parsed.success) throw new ApiFault(502, 'PROVIDER_INVALID_RESPONSE', 'Location data could not be read.')
      const places: Place[] = []
      let partial = false
      for (const candidate of parsed.data.results) {
        const item = recordSchema.safeParse(candidate)
        if (!item.success) { partial = true; continue }
        const value = item.data
        if (value.country_code.toLowerCase() !== 'us') continue
        if (!stateCodeSchema.safeParse(value.state_code.toUpperCase()).success) continue
        if (value.result_type !== (kind === 'zip' ? 'postcode' : 'city')) continue
        if (exactZip && value.postcode !== exactZip) continue
        const city = value.city?.trim() || (kind === 'city' ? value.name?.trim() : undefined)
        const normalized = placeSchema.safeParse({
          id: value.place_id, city, state: value.state_code.toUpperCase(), countryCode: 'us',
          label: `${city}, ${value.state_code.toUpperCase()}${kind === 'zip' ? ` ${value.postcode}` : ''}`,
          postcode: /^\d{5}$/u.test(value.postcode ?? '') ? value.postcode : null,
          coordinates: { lat: value.lat, lon: value.lon }, timeZone: value.timezone.name,
        })
        if (!normalized.success) { partial = true; continue }
        if (!places.some(place => place.id === normalized.data.id)) places.push(normalized.data)
      }
      if (partial && !places.length && parsed.data.results.length) {
        throw new ApiFault(502, 'PROVIDER_INVALID_RESPONSE', 'Location data was incomplete or unsupported.')
      }
      return { places, partial, retrievedAt: new Date().toISOString() }
    } catch (error) {
      if (error instanceof ApiFault) throw error
      if (controller.signal.aborted) throw timeout
      if (error instanceof SyntaxError) throw new ApiFault(502, 'PROVIDER_INVALID_RESPONSE', 'Location data could not be read.')
      throw new ApiFault(502, 'PROVIDER_UNAVAILABLE', 'Location lookup is temporarily unavailable.')
    } finally { clearTimeout(timer) }
  }
}
