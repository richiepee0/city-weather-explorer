import { z } from 'zod'
import { coordinatesSchema, locationMetaSchema, referenceSchema, stateCodeSchema } from './location'

export const ATTRACTION_RADIUS_METERS = 24140.16
export const attractionCategories = ['museums', 'parks', 'landmarks', 'zoos', 'restaurants', 'spas', 'nails'] as const
// Keep legacy data readable while pausing new self-care discovery requests.
export const enabledAttractionCategories = ['museums', 'parks', 'landmarks', 'zoos', 'restaurants'] as const
export const enabledAttractionCategorySchema = z.enum(enabledAttractionCategories)
export const defaultAttractionCategories = ['museums', 'parks', 'landmarks', 'zoos'] as const
export const attractionCategorySchema = z.enum(attractionCategories)
export type AttractionCategory = z.infer<typeof attractionCategorySchema>
export const attractionCategoryLabels: Record<AttractionCategory, string> = { museums: 'Museums', parks: 'Parks', landmarks: 'Landmarks', zoos: 'Zoos', restaurants: 'Restaurants', spas: 'Spas', nails: 'Manicure & pedicure' }
const text = (max: number) => z.string().trim().min(1).max(max).refine(value => Array.from(value).every(char => char.codePointAt(0)! >= 32 && char.codePointAt(0)! !== 127))
export function safeWebsite(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2048 || /\s/u.test(value)
    || Array.from(value).some(char => char.codePointAt(0)! < 32 || char.codePointAt(0)! === 127)) return null
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password || url.port || !url.hostname.includes('.')
      || /(?:^|\.)(?:localhost|local|internal|test|invalid)$/iu.test(url.hostname)
      || /^\d+(?:\.\d+){3}$/u.test(url.hostname) || url.hostname.includes(':')) return null
    return url.href
  } catch { return null }
}
export const wikidataIdSchema = z.string().regex(/^Q[1-9]\d{0,11}$/u)
export const attractionSchema = z.object({
  id: text(512), name: text(200), categories: z.array(attractionCategorySchema).min(1).max(7)
    .refine(value => new Set(value).size === value.length),
  sourceCategories: z.array(text(160)).min(1).max(700),
  countryCode: z.literal('us'), state: stateCodeSchema, coordinates: coordinatesSchema,
  distanceMeters: z.number().min(0).max(ATTRACTION_RADIUS_METERS), address: text(500).nullable(),
  website: z.string().max(2048).refine(value => safeWebsite(value) === value).nullable(),
  wikidata: wikidataIdSchema.optional(),
}).strict()
export const attractionsRequestSchema = z.object({ descriptor: referenceSchema, category: enabledAttractionCategorySchema.optional() }).strict()
export const attractionsDataSchema = z.object({
  places: z.array(attractionSchema).max(80),
  unavailable: z.array(attractionCategorySchema).max(7).refine(value => new Set(value).size === value.length),
  retrievedAt: z.string().datetime(), partial: z.boolean(), coverageLimited: z.literal(true),
  reasons: z.array(z.enum(['source_coverage', 'result_limit', 'invalid_items', 'category_failure', 'deadline', 'rate_limited'])).max(6),
  retryAfterSeconds: z.number().int().min(1).max(86400).optional(),
}).strict()
export const attractionsResponseSchema = z.object({ places: attractionsDataSchema.shape.places,
  meta: locationMetaSchema.extend({ unavailable: attractionsDataSchema.shape.unavailable, coverageLimited: z.literal(true),
    radiusMeters: z.literal(ATTRACTION_RADIUS_METERS), reasons: attractionsDataSchema.shape.reasons,
    retryAfterSeconds: attractionsDataSchema.shape.retryAfterSeconds }),
}).strict()
export type Attraction = z.infer<typeof attractionSchema>
export type AttractionsData = z.infer<typeof attractionsDataSchema>
export type AttractionsResponse = z.infer<typeof attractionsResponseSchema>
