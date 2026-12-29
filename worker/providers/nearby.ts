import type { Place } from '../../shared/contracts/location'
import { NEARBY_RADIUS_METERS, type NearbyResult } from '../../shared/contracts/nearby'
import { distanceMeters } from '../../shared/distance'
import { ApiFault } from '../http'
import type { ProviderResult } from './geoapify'

export type Candidate = { id: string; coordinates: Place['coordinates'] }
export type CandidatePage = { candidates: Candidate[]; partial: boolean; hasMore: boolean }
export type NearbyReply = { ok: true; result: NearbyResult } | {
  ok: false; status: number; code: ApiFault['code']; message: string; retryAfterSeconds?: number
}
export interface NearbyNamespace { getByName(name: string): { nearby(coordinates: Place['coordinates']): Promise<NearbyReply> } }
export interface DiscoveryProvider {
  // Includes queue/pacing time; the budget coordinator separately caps each I/O.
  reverse(coordinates: Place['coordinates'], remainingMs?: number): Promise<ProviderResult>
  candidates(coordinates: Place['coordinates'], offset: number, remainingMs: number): Promise<CandidatePage>
}
const identity = (place: Place) => `${place.countryCode}:${place.state}:${place.id}`
const deadlineFault = () => new ApiFault(504, 'PROVIDER_TIMEOUT', 'Nearby-city discovery took too long. Please retry.')

// This coordinator lives beside the existing provider budget inside its fixed-name
// Durable Object. Every call below must pass through the same persisted reservation.
export class NearbyDiscovery {
  private readonly mappings = new Map<string, { place: Place; expiresAt: number }>()
  private busy = false
  private readonly provider: DiscoveryProvider
  private readonly now: () => number
  constructor(provider: DiscoveryProvider, now = Date.now) { this.provider = provider; this.now = now }
  async discover(origin: Place['coordinates']): Promise<NearbyReply> {
    if (this.busy) return { ok: false, status: 429, code: 'RATE_LIMITED', message: 'Nearby discovery is already running. Please wait.', retryAfterSeconds: 15 }
    this.busy = true
    const deadline = this.now() + 15000
    // Queue wait and pacing use the remaining discovery budget. The shared
    // coordinator caps actual provider I/O at five seconds after dispatch.
    const remaining = () => { const ms = deadline - this.now(); if (ms <= 0) throw deadlineFault(); return ms }
    const reasons = new Set<NearbyResult['reasons'][number]>(['source_coverage'])
    let retryAfterSeconds: number | undefined
    const cities = new Map<string, NearbyResult['cities'][number]>()
    let partial = false, resolutions = 0
    const seen = new Set<string>()
    try {
      // Resolve even city/ZIP origins: point IDs and city-boundary IDs differ.
      // Exact origin coordinates never enter the public candidate mapping cache.
      const selected = await this.provider.reverse(origin, remaining())
      const canonical = selected.places[0]
      if (!canonical) throw new ApiFault(502, 'PROVIDER_INVALID_RESPONSE', 'The selected city could not be verified. Please search again.')
      partial = selected.partial
      try {
        pages: for (let page = 0; page < 2; page++) {
          const result = await this.provider.candidates(origin, page * 20, remaining())
          if (result.partial) { partial = true; reasons.add('invalid_candidates') }
          for (const candidate of result.candidates) {
            remaining()
            const key = `${candidate.id}:${candidate.coordinates.lat}:${candidate.coordinates.lon}`
            if (seen.has(key) || distanceMeters(origin, candidate.coordinates) > NEARBY_RADIUS_METERS) continue
            seen.add(key)
            let place: Place | undefined
            const cached = this.mappings.get(key)
            if (cached && cached.expiresAt > this.now()) place = cached.place
            else {
              if (resolutions >= 12) { partial = true; reasons.add('lookup_limit'); break pages }
              resolutions++
              const resolved = await this.provider.reverse(candidate.coordinates, remaining())
              if (resolved.partial) { partial = true; reasons.add('invalid_candidates') }
              place = resolved.places[0]
              if (place) {
                this.mappings.delete(key)
                if (this.mappings.size >= 500) this.mappings.delete(this.mappings.keys().next().value!)
                this.mappings.set(key, { place, expiresAt: this.now() + 86400000 })
              }
            }
            if (!place || identity(place) === identity(canonical)) continue
            const meters = distanceMeters(origin, place.coordinates)
            if (meters <= NEARBY_RADIUS_METERS) cities.set(identity(place), { place, distanceMeters: meters })
          }
          if (!result.hasMore) break
          if (page === 1) { partial = true; reasons.add('candidate_limit') }
        }
      } catch (error) {
        partial = true
        if (error instanceof ApiFault && error.status === 429) { reasons.add('rate_limited'); retryAfterSeconds = error.retryAfterSeconds ?? 60 }
        else reasons.add(error instanceof ApiFault && error.status === 504 ? 'deadline' : 'provider_failure')
      }
      return { ok: true, result: { cities: [...cities.values()].sort((a, b) => a.distanceMeters - b.distanceMeters || a.place.id.localeCompare(b.place.id)).slice(0, 5),
        retrievedAt: new Date(this.now()).toISOString(), partial, coverageLimited: true, reasons: [...reasons],
        ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }) } }
    } catch (error) {
      const fault = error instanceof ApiFault ? error : new ApiFault(503, 'SERVICE_UNAVAILABLE', 'Nearby cities are temporarily unavailable.')
      return { ok: false, status: fault.status, code: fault.code, message: fault.message, retryAfterSeconds: fault.retryAfterSeconds }
    } finally { this.busy = false }
  }
}
