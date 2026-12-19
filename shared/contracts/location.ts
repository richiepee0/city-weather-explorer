import { z } from 'zod'

export const stateCodeSchema = z.enum([
  'AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'DC', 'FL', 'GA', 'HI',
  'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME', 'MD', 'MA', 'MI', 'MN',
  'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ', 'NM', 'NY', 'NC', 'ND', 'OH',
  'OK', 'OR', 'PA', 'RI', 'SC', 'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY',
])
const hasNoControls = (value: string) => Array.from(value).every(character => {
  const code = character.codePointAt(0)!
  return code >= 32 && code !== 127
})
const text = z.string().trim().min(1).max(160).refine(hasNoControls)
export const coordinatesSchema = z.object({
  lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180),
}).strict()
export const placeSchema = z.object({
  id: z.string().min(1).max(512), city: text, state: stateCodeSchema,
  countryCode: z.literal('us'), label: z.string().min(1).max(200),
  postcode: z.string().regex(/^\d{5}$/u).nullable(),
  timeZone: z.string().min(1).max(80).refine(value => {
    try { new Intl.DateTimeFormat('en', { timeZone: value }); return true } catch { return false }
  }),
  coordinates: coordinatesSchema,
}).strict()
export const originSchema = z.object({ kind: z.enum(['city', 'zip', 'device']), place: placeSchema,
  retrievedAt: z.string().datetime() }).strict()
export const locationSearchRequestSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('city'), query: z.string().trim().min(2).max(100)
    .refine(value => /\p{L}/u.test(value) && hasNoControls(value)) }).strict(),
  z.object({ type: z.literal('zip'), query: z.string().regex(/^\d{5}$/u) }).strict(),
])
export const referenceSchema = z.string().min(1).max(4096)
export const locationResolveRequestSchema = z.discriminatedUnion('source', [
  z.object({ source: z.literal('option'), optionRef: referenceSchema }).strict(),
  z.object({ source: z.literal('device'), coordinates: coordinatesSchema }).strict(),
  z.object({ source: z.literal('renewal'), descriptor: referenceSchema }).strict(),
])
export const locationMetaSchema = z.object({
  requestId: z.string().uuid(), retrievedAt: z.string().datetime(), partial: z.boolean(),
  source: z.object({ name: z.literal('Geoapify'), url: z.literal('https://www.geoapify.com/'),
    attribution: z.literal('Powered by Geoapify | © OpenStreetMap contributors') }),
})
export const locationSearchResponseSchema = z.object({
  options: z.array(z.object({ reference: referenceSchema, origin: originSchema })).max(5), meta: locationMetaSchema,
})
export const locationResolveResponseSchema = z.object({
  location: originSchema, descriptor: referenceSchema, expiresAt: z.string().datetime(), meta: locationMetaSchema,
})
export type LocationSearchRequest = z.infer<typeof locationSearchRequestSchema>
export type Place = z.infer<typeof placeSchema>
export type LocationOrigin = z.infer<typeof originSchema>
export type LocationSearchResponse = z.infer<typeof locationSearchResponseSchema>
export type LocationResolveResponse = z.infer<typeof locationResolveResponseSchema>
