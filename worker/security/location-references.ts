import { z } from 'zod'
import { originSchema, referenceSchema, type LocationOrigin } from '../../shared/contracts/location'
import { ApiFault } from '../http'

export const ORIGIN_LIFETIME_SECONDS = 2 * 60 * 60
const OPTION_LIFETIME_SECONDS = 24 * 60 * 60
const claimsSchema = z.object({
  version: z.literal(1), purpose: z.enum(['option', 'origin']),
  issuedAt: z.number().int().nonnegative(), expiresAt: z.number().int().nonnegative(),
  origin: originSchema,
}).strict()
const encoder = new TextEncoder()
const invalid = () => new ApiFault(400, 'INVALID_LOCATION_REFERENCE', 'Select a location again.')

function encode(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/gu, '-').replace(/\//gu, '_').replace(/=+$/u, '')
}
function decode(value: string) {
  if (!/^[A-Za-z0-9_-]+$/u.test(value)) throw invalid()
  const binary = atob(value.replace(/-/gu, '+').replace(/_/gu, '/') + '='.repeat((4 - value.length % 4) % 4))
  return Uint8Array.from(binary, char => char.charCodeAt(0))
}
export function hasSigningSecret(secret: string | undefined): secret is string {
  return typeof secret === 'string' && encoder.encode(secret).byteLength >= 32
    && !secret.startsWith('replace-with-')
}
export class LocationReferences {
  private readonly key: Promise<CryptoKey>
  private readonly now: () => number
  constructor(secret: string, now: () => number = Date.now) {
    if (!hasSigningSecret(secret)) throw new ApiFault(503, 'SERVICE_UNAVAILABLE', 'Location signing is not configured.')
    this.now = now
    this.key = crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
  }
  async issue(origin: LocationOrigin, purpose: 'option' | 'origin') {
    const issuedAt = Math.floor(this.now() / 1000)
    const expiresAt = issuedAt + (purpose === 'option' ? OPTION_LIFETIME_SECONDS : ORIGIN_LIFETIME_SECONDS)
    const claims = claimsSchema.parse({ version: 1, purpose, issuedAt, expiresAt, origin })
    const payload = encode(encoder.encode(JSON.stringify(claims)))
    const signature = await crypto.subtle.sign('HMAC', await this.key, encoder.encode(payload))
    return { reference: `${payload}.${encode(new Uint8Array(signature))}`, expiresAt }
  }
  async verify(reference: string, purpose: 'option' | 'origin', renewal = false): Promise<LocationOrigin> {
    try {
      referenceSchema.parse(reference)
      const parts = reference.split('.')
      if (parts.length !== 2 || decode(parts[1]).length !== 32) throw invalid()
      if (!await crypto.subtle.verify('HMAC', await this.key, decode(parts[1]), encoder.encode(parts[0]))) throw invalid()
      const claims = claimsSchema.parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(decode(parts[0]))) as unknown)
      const now = Math.floor(this.now() / 1000)
      const lifetime = purpose === 'option' ? OPTION_LIFETIME_SECONDS : ORIGIN_LIFETIME_SECONDS
      if (claims.purpose !== purpose || claims.issuedAt > now || claims.expiresAt - claims.issuedAt !== lifetime
        || (purpose === 'option' && claims.origin.kind === 'device')) throw invalid()
      // A signed origin may be re-resolved once per client renewal attempt within 24 hours of issue.
      // It is never accepted by dependent routes after its ordinary two-hour expiry.
      if (renewal ? now >= claims.issuedAt + OPTION_LIFETIME_SECONDS : now >= claims.expiresAt) {
        throw new ApiFault(410, 'LOCATION_EXPIRED', 'This location has expired. Search again or retry location resolution.')
      }
      return claims.origin
    } catch (error) {
      if (error instanceof ApiFault) throw error
      throw invalid()
    }
  }
}
