import { z } from 'zod'
import { locationMetaSchema, locationResolveResponseSchema, placeSchema, referenceSchema } from './location'

export const NEARBY_RADIUS_METERS = 48280.32
export const nearbyRequestSchema = z.object({ descriptor: referenceSchema }).strict()
export const nearbyResultSchema = z.object({
  cities: z.array(z.object({ place: placeSchema, distanceMeters: z.number().min(0).max(NEARBY_RADIUS_METERS) }).strict()).max(5),
  retrievedAt: z.string().datetime(), partial: z.boolean(), coverageLimited: z.literal(true),
  reasons: z.array(z.enum(['source_coverage', 'candidate_limit', 'lookup_limit', 'deadline', 'provider_failure', 'rate_limited', 'invalid_candidates'])).max(7),
  retryAfterSeconds: z.number().int().min(1).max(86400).optional(),
}).strict()
export const nearbyResponseSchema = z.object({
  cities: z.array(z.object({ selection: locationResolveResponseSchema, distanceMeters: z.number().min(0).max(NEARBY_RADIUS_METERS) }).strict()).max(5),
  meta: locationMetaSchema.extend({ coverageLimited: z.literal(true), radiusMeters: z.literal(NEARBY_RADIUS_METERS),
    reasons: nearbyResultSchema.shape.reasons, retryAfterSeconds: nearbyResultSchema.shape.retryAfterSeconds }),
}).strict()
export type NearbyResult = z.infer<typeof nearbyResultSchema>
export type NearbyResponse = z.infer<typeof nearbyResponseSchema>
