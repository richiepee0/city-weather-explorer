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
export const commonsFileSchema = text(240).refine(value => /^File:[^|#<>[\]{}]+\.(?:jpe?g|png|webp)$/iu.test(value))
export function sourceCommonsFile(value: unknown): string | undefined {
  const direct = commonsFileSchema.safeParse(value)
  if (direct.success) return direct.data
  if (typeof value !== 'string' || value.length > 2048) return undefined
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.port || url.username || url.password || url.search || url.hash) return undefined
    let file: string | undefined
    if (url.hostname === 'commons.wikimedia.org' && url.pathname.startsWith('/wiki/File:')) file = decodeURIComponent(url.pathname.slice('/wiki/'.length))
    if ((url.hostname === 'upload.wikimedia.org' && url.pathname.startsWith('/wikipedia/commons/'))
      || (url.hostname === 'thumb.wikimedia.org' && url.pathname.startsWith('/wikipedia/commons/thumb/'))) {
      const parts = url.pathname.split('/')
      file = `File:${decodeURIComponent(parts[url.pathname.startsWith('/wikipedia/commons/thumb/') ? parts.length - 2 : parts.length - 1])}`
    }
    const parsed = commonsFileSchema.safeParse(file)
    return parsed.success ? parsed.data : undefined
  } catch { return undefined }
}
export const wikidataIdSchema = z.string().regex(/^Q[1-9]\d{0,11}$/u)
export const wikipediaTitleSchema = text(240).refine(value => !/[|#<>[\]{}]/u.test(value))
export function sourceWikipedia(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  let title: string | undefined
  if (value.startsWith('en:')) title = value.slice(3)
  else try {
    const url = new URL(value)
    if (url.protocol === 'https:' && url.hostname === 'en.wikipedia.org' && !url.port && !url.username && !url.password && !url.search && !url.hash && url.pathname.startsWith('/wiki/')) title = decodeURIComponent(url.pathname.slice(6))
  } catch { return undefined }
  const parsed = wikipediaTitleSchema.safeParse(title?.replace(/_/gu, ' '))
  return parsed.success ? parsed.data : undefined
}
const fixedUrl = (host: string, prefix: string) => z.string().max(2048).refine(value => {
  try { const url = new URL(value); return url.protocol === 'https:' && url.hostname === host && !url.port && !url.username && !url.password && url.pathname.startsWith(prefix) && !url.hash && !url.search } catch { return false }
})
export const attractionPhotoSchema = z.object({
  url: z.union([fixedUrl('upload.wikimedia.org', '/wikipedia/commons/'), fixedUrl('thumb.wikimedia.org', '/wikipedia/commons/thumb/')])
    .refine(value => { try { return /\.(?:jpe?g|png|webp)$/iu.test(new URL(value).pathname) } catch { return false } }),
  pageUrl: fixedUrl('commons.wikimedia.org', '/wiki/File:'),
  author: text(300), license: z.enum(['CC BY 4.0', 'CC BY-SA 4.0', 'CC BY 3.0', 'CC BY-SA 3.0', 'CC0', 'Public domain']),
  licenseUrl: fixedUrl('creativecommons.org', '/'),
}).strict()
export const attractionSchema = z.object({
  id: text(512), name: text(200), categories: z.array(attractionCategorySchema).min(1).max(7)
    .refine(value => new Set(value).size === value.length),
  sourceCategories: z.array(text(160)).min(1).max(700),
  countryCode: z.literal('us'), state: stateCodeSchema, coordinates: coordinatesSchema,
  distanceMeters: z.number().min(0).max(ATTRACTION_RADIUS_METERS), address: text(500).nullable(),
  website: z.string().max(2048).refine(value => safeWebsite(value) === value).nullable(),
  wikidata: wikidataIdSchema.optional(), wikipedia: wikipediaTitleSchema.optional(), commonsFile: commonsFileSchema.optional(), photo: attractionPhotoSchema.optional(),
}).strict()
export const attractionsRequestSchema = z.object({ descriptor: referenceSchema, category: enabledAttractionCategorySchema.optional() }).strict()
export const attractionPhotoRequestSchema = z.object({ descriptor: referenceSchema, placeId: text(512) }).strict()
export const photoDiagnosticSchema = z.object({
  status: z.enum(['available', 'no_reference', 'no_image', 'metadata_unavailable', 'metadata_rejected']),
  reason: z.enum(['timeout', 'network', 'http', 'invalid_response', 'busy', 'deadline', 'cooldown']).optional(),
  stage: z.enum(['wikipedia', 'wikidata', 'commons']).optional(),
  upstreamStatus: z.number().int().min(100).max(599).optional(),
}).strict()
export type PhotoDiagnostic = z.infer<typeof photoDiagnosticSchema>
export const attractionPhotoResponseSchema = z.object({ placeId: text(512), photo: attractionPhotoSchema.nullable(), diagnostic: photoDiagnosticSchema.optional() }).strict()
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
