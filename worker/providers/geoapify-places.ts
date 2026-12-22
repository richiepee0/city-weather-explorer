import { z } from 'zod'
import { coordinatesSchema, stateCodeSchema, type Place } from '../../shared/contracts/location'
import { NEARBY_RADIUS_METERS } from '../../shared/contracts/nearby'
import { ApiFault, readLimitedJson } from '../http'
import type { CandidatePage } from './nearby'

const categories = ['city', 'town', 'village', 'borough', 'township', 'municipality'].map(value => `populated_place.${value}`)
const featureSchema = z.object({ properties: z.object({ place_id: z.string().min(1).max(512), country_code: z.string(),
  state_code: z.string(), categories: z.array(z.string()).max(100), lat: z.number(), lon: z.number() }) })
export async function discoverCandidates(apiKey: string, point: Place['coordinates'], offset: number, timeoutMs: number,
  fetcher: typeof fetch = fetch): Promise<CandidatePage> {
  const url = new URL('https://api.geoapify.com/v2/places')
  for (const [key, value] of Object.entries({ apiKey, categories: categories.join(','),
    filter: `circle:${point.lon},${point.lat},${NEARBY_RADIUS_METERS}`, bias: `proximity:${point.lon},${point.lat}`,
    limit: '20', offset: String(offset), lang: 'en' })) url.searchParams.set(key, value)
  const controller = new AbortController(), started = Date.now()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const invalid = () => new ApiFault(502, 'PROVIDER_INVALID_RESPONSE', 'Nearby-city data could not be read.')
  const timeout = new ApiFault(504, 'PROVIDER_TIMEOUT', 'Nearby-city discovery took too long. Please retry.')
  try {
    const response = await fetcher(url, { redirect: 'manual', signal: controller.signal, headers: { Accept: 'application/json' } })
    if (response.status === 429) {
      const raw = response.headers.get('Retry-After')
      const seconds = raw && /^\d+$/u.test(raw) ? Number(raw) : raw ? Math.ceil((Date.parse(raw) - Date.now()) / 1000) : 60
      throw new ApiFault(429, 'RATE_LIMITED', 'Nearby cities are temporarily limited. Please wait.', Number.isFinite(seconds) ? Math.max(1, Math.min(3600, seconds)) : 60)
    }
    if (!response.ok) throw new ApiFault(502, 'PROVIDER_UNAVAILABLE', 'Nearby cities are temporarily unavailable.')
    if (!/^application\/(?:[\w.+-]+\+)?json(?:;|$)/iu.test(response.headers.get('Content-Type') ?? '')) throw invalid()
    const raw = await readLimitedJson(response.body, 512 * 1024, Math.max(1, timeoutMs - (Date.now() - started)), invalid(), timeout)
    const parsed = z.object({ type: z.literal('FeatureCollection'), features: z.array(z.unknown()).max(20) }).safeParse(raw)
    if (!parsed.success) throw invalid()
    const candidates: CandidatePage['candidates'] = []
    let partial = false
    for (const feature of parsed.data.features) {
      const item = featureSchema.safeParse(feature)
      if (!item.success) { partial = true; continue }
      const value = item.data.properties
      if (value.country_code.toLowerCase() !== 'us' || !stateCodeSchema.safeParse(value.state_code.toUpperCase()).success
        || !value.categories.some(category => categories.includes(category))) continue
      const coordinates = coordinatesSchema.safeParse({ lat: value.lat, lon: value.lon })
      if (!coordinates.success) { partial = true; continue }
      candidates.push({ id: value.place_id, coordinates: coordinates.data })
    }
    return { candidates, partial, hasMore: parsed.data.features.length === 20 }
  } catch (error) {
    if (error instanceof ApiFault) throw error
    if (controller.signal.aborted) throw timeout
    if (error instanceof SyntaxError) throw invalid()
    throw new ApiFault(502, 'PROVIDER_UNAVAILABLE', 'Nearby cities are temporarily unavailable.')
  } finally { clearTimeout(timer) }
}
