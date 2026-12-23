import { z } from 'zod'
import { coordinatesSchema, stateCodeSchema } from '../../shared/contracts/location'
import { ATTRACTION_RADIUS_METERS, attractionCategorySchema, attractionSchema, sourceCommonsFile, sourceWikipedia, wikidataIdSchema, safeWebsite, type Attraction, type AttractionCategory } from '../../shared/contracts/attractions'
import { distanceMeters } from '../../shared/distance'
import { ApiFault, readLimitedJson } from '../http'

export const attractionProviderCategories: Record<AttractionCategory, string[]> = {
  museums: ['entertainment.museum'], parks: ['leisure.park'], landmarks: ['tourism.sights', 'tourism.attraction'], zoos: ['entertainment.zoo'],
  restaurants: ['catering.restaurant'], spas: ['service.beauty.spa', 'leisure.spa'], nails: ['service.beauty'],
}
export type AttractionPage = { places: Attraction[]; partial: boolean; limited: boolean }
export const attractionFeatureSchema = z.object({ properties: z.object({ place_id: z.string().min(1).max(512), name: z.string(),
  country_code: z.string(), state_code: z.string(), lat: z.number(), lon: z.number(), categories: z.array(z.string()).min(1).max(100),
  formatted: z.unknown().optional(), address_line1: z.unknown().optional(), address_line2: z.unknown().optional(),
  wiki_and_media: z.unknown().optional(), website: z.unknown().optional(), datasource: z.unknown().optional(),
}) })
export function categoriesFor(value: z.infer<typeof attractionFeatureSchema>['properties']) {
  const groups = (Object.keys(attractionProviderCategories) as AttractionCategory[]).filter(group => value.categories.some(code =>
    attractionProviderCategories[group].some(root => code === root || code.startsWith(`${root}.`))))
  // Beauty is broad. Only explicit nail-service names/tags enter this category.
  const raw = z.object({ raw: z.record(z.string(), z.unknown()).optional() }).safeParse(value.datasource)
  const nails = raw.success && typeof raw.data.raw?.beauty === 'string' && /^(?:nails|manicure|pedicure)$/u.test(raw.data.raw.beauty)
  return groups.filter(group => group !== 'nails' || nails || /\b(?:nails?|manicures?|pedicures?)\b/iu.test(value.name))
}
export function mediaReferences(value: z.infer<typeof attractionFeatureSchema>['properties']) {
  const source = z.object({ raw: z.record(z.string(), z.unknown()).optional() }).safeParse(value.datasource)
  const raw = source.success ? source.data.raw : undefined
  const media = z.record(z.string(), z.unknown()).safeParse(value.wiki_and_media)
  const wikidata = [media.success ? media.data.wikidata : undefined, raw?.wikidata].map(value => wikidataIdSchema.safeParse(value)).find(value => value.success)
  const wikipedia = [media.success ? media.data.wikipedia : undefined, raw?.wikipedia].map(sourceWikipedia).find(Boolean)
  const commonsFile = [media.success ? media.data.wikimedia_commons : undefined, media.success ? media.data.image : undefined, raw?.wikimedia_commons, raw?.image].map(sourceCommonsFile).find(Boolean)
  return { ...(wikidata?.success ? { wikidata: wikidata.data } : {}), ...(wikipedia ? { wikipedia } : {}), ...(commonsFile ? { commonsFile } : {}) }
}
function optionalText(value: unknown, max: number) {
  return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max
    && Array.from(value).every(char => char.codePointAt(0)! >= 32 && char.codePointAt(0)! !== 127) ? value.trim() : null
}
export async function loadAttractionCategory(apiKey: string, origin: { lat: number; lon: number }, category: AttractionCategory,
  timeoutMs: number, fetcher: typeof fetch = fetch): Promise<AttractionPage> {
  // Both the endpoint and category mapping are application-owned, never caller URLs.
  const selected = attractionCategorySchema.parse(category)
  const url = new URL('https://api.geoapify.com/v2/places')
  for (const [key, value] of Object.entries({ apiKey, categories: attractionProviderCategories[selected].join(','), conditions: 'named',
    filter: `circle:${origin.lon},${origin.lat},${ATTRACTION_RADIUS_METERS}`, bias: `proximity:${origin.lon},${origin.lat}`,
    limit: '20', offset: '0', lang: 'en' })) url.searchParams.set(key, value)
  if (selected === 'nails') url.searchParams.set('name', 'nail')
  const controller = new AbortController(), started = Date.now()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const invalid = () => new ApiFault(502, 'PROVIDER_INVALID_RESPONSE', 'Attraction data could not be read.')
  const timeout = new ApiFault(504, 'PROVIDER_TIMEOUT', 'Attraction lookup took too long. Please retry.')
  try {
    const response = await fetcher(url, { redirect: 'manual', signal: controller.signal, headers: { Accept: 'application/json' } })
    if (response.status === 429) {
      const raw = response.headers.get('Retry-After')
      const seconds = raw && /^\d+$/u.test(raw) ? Number(raw) : raw ? Math.ceil((Date.parse(raw) - Date.now()) / 1000) : 60
      throw new ApiFault(429, 'RATE_LIMITED', 'Attractions are temporarily limited. Please wait.', Number.isFinite(seconds) ? Math.min(3600, Math.max(1, seconds)) : 60)
    }
    if (!response.ok) throw new ApiFault(502, 'PROVIDER_UNAVAILABLE', 'Attractions are temporarily unavailable.')
    if (!/^application\/(?:[\w.+-]+\+)?json(?:;|$)/iu.test(response.headers.get('Content-Type') ?? '')) throw invalid()
    const raw = await readLimitedJson(response.body, 512 * 1024, Math.max(1, timeoutMs - (Date.now() - started)), invalid(), timeout)
    const collection = z.object({ type: z.literal('FeatureCollection'), features: z.array(z.unknown()).max(20) }).safeParse(raw)
    if (!collection.success) throw invalid()
    const places: Attraction[] = []
    let partial = false
    for (const candidate of collection.data.features) {
      const item = attractionFeatureSchema.safeParse(candidate)
      if (!item.success) { partial = true; continue }
      const value = item.data.properties
      if (value.country_code.toLowerCase() !== 'us' || !stateCodeSchema.safeParse(value.state_code.toUpperCase()).success) continue
      const coordinates = coordinatesSchema.safeParse({ lat: value.lat, lon: value.lon })
      if (!coordinates.success) { partial = true; continue }
      const meters = distanceMeters(origin, coordinates.data)
      if (meters > ATTRACTION_RADIUS_METERS) continue
      const categories = categoriesFor(value)
      if (!categories.includes(selected)) { partial = true; continue }
      const address = optionalText(value.formatted, 500) ?? optionalText([value.address_line1, value.address_line2]
        .map(part => optionalText(part, 250)).filter(Boolean).join(', '), 500)
      const source = z.object({ raw: z.record(z.string(), z.unknown()).optional() }).safeParse(value.datasource)
      const rawWebsite = source.success ? source.data.raw : undefined
      const parsed = attractionSchema.safeParse({ id: value.place_id, name: value.name, countryCode: 'us', state: value.state_code.toUpperCase(),
        ...mediaReferences(value),
        coordinates: coordinates.data, distanceMeters: meters, categories, sourceCategories: value.categories, address,
        website: safeWebsite(value.website) ?? safeWebsite(rawWebsite?.website) ?? safeWebsite(rawWebsite?.['contact:website']) })
      if (!parsed.success) { partial = true; continue }
      places.push(parsed.data)
    }
    return { places, partial, limited: collection.data.features.length === 20 }
  } catch (error) {
    if (error instanceof ApiFault) throw error
    if (controller.signal.aborted) throw timeout
    if (error instanceof SyntaxError) throw invalid()
    throw new ApiFault(502, 'PROVIDER_UNAVAILABLE', 'Attractions are temporarily unavailable.')
  } finally { clearTimeout(timer) }
}
