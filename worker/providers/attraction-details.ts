import { z } from 'zod'
import type { Attraction } from '../../shared/contracts/attractions'
import { venueName } from '../../shared/attraction-identity'
import { distanceMeters } from '../../shared/distance'
import { ApiFault, readLimitedJson } from '../http'
import { attractionFeatureSchema, mediaReferences } from './attraction-places'

// One exact, application-known venue. No arbitrary URLs, free-text photo search,
// nearby/building features or caller-provided media references are accepted.
export async function loadAttractionDetails(apiKey: string, place: Attraction, timeoutMs: number, fetcher: typeof fetch = fetch): Promise<Attraction> {
  const url = new URL('https://api.geoapify.com/v2/place-details')
  for (const [key, value] of Object.entries({ apiKey, id: place.id, features: 'details', lang: 'en' })) url.searchParams.set(key, value)
  const controller = new AbortController(), started = Date.now()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const invalid = new ApiFault(502, 'PROVIDER_INVALID_RESPONSE', 'Venue photo details could not be read.')
  const timeout = new ApiFault(504, 'PROVIDER_TIMEOUT', 'Venue photo lookup took too long.')
  try {
    const response = await fetcher(url, { redirect: 'manual', signal: controller.signal, headers: { Accept: 'application/json' } })
    if (response.status === 429) {
      const raw = response.headers.get('Retry-After'), seconds = raw && /^\d+$/u.test(raw) ? Number(raw) : 60
      throw new ApiFault(429, 'RATE_LIMITED', 'Venue photos are temporarily limited.', Math.max(1, Math.min(86400, seconds)))
    }
    if (!response.ok) throw new ApiFault(502, 'PROVIDER_UNAVAILABLE', 'Venue photo details are unavailable.')
    if (!/^application\/(?:[\w.+-]+\+)?json(?:;|$)/iu.test(response.headers.get('Content-Type') ?? '')) throw invalid
    const raw = await readLimitedJson(response.body, 256 * 1024, Math.max(1, timeoutMs - (Date.now() - started)), invalid, timeout)
    const collection = z.object({ features: z.array(z.unknown()).max(1) }).safeParse(raw)
    const parsed = attractionFeatureSchema.safeParse(collection.success ? collection.data.features[0] : null)
    if (!parsed.success) throw invalid
    const value = parsed.data.properties
    // IDs can be canonicalized by Details. Require the same named public venue,
    // state and a nearby point before accepting any linked media identity.
    if (value.country_code.toLowerCase() !== 'us' || value.state_code.toUpperCase() !== place.state
      || venueName(value.name) !== venueName(place.name) || !Number.isFinite(value.lat) || !Number.isFinite(value.lon)
      || Math.abs(value.lat) > 90 || Math.abs(value.lon) > 180
      || distanceMeters(place.coordinates, { lat: value.lat, lon: value.lon }) > 150) throw invalid
    const media = mediaReferences(value)
    if (place.wikidata && media.wikidata && place.wikidata !== media.wikidata) throw invalid
    return { ...place, ...media }
  } catch (error) {
    if (error instanceof ApiFault) throw error
    if (controller.signal.aborted) throw timeout
    throw invalid
  } finally { clearTimeout(timer) }
}
