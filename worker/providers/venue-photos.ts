import { ATTRACTION_RADIUS_METERS, enabledAttractionCategories, type Attraction, type attractionPhotoResponseSchema } from '../../shared/contracts/attractions'
import type { z } from 'zod'
import { distanceMeters } from '../../shared/distance'
import { ApiFault } from '../http'
import { venueName } from '../../shared/attraction-identity'
import type { BudgetReply } from './geoapify-budget'
import type { AttractionPhotos } from './attraction-photos'

type Result = z.infer<typeof attractionPhotoResponseSchema>
export class VenuePhotos {
  private readonly known = new Map<string, { place: Attraction; until: number }>()
  private readonly cache = new Map<string, { result: Result; until: number }>()
  private readonly running = new Map<string, Promise<Result>>()
  private readonly details: (place: Attraction) => Promise<Attraction>
  private readonly media: Pick<AttractionPhotos, 'enrich'>
  private readonly now: () => number
  constructor(details: (place: Attraction) => Promise<Attraction>, media: Pick<AttractionPhotos, 'enrich'>, now = Date.now) {
    this.details = details; this.media = media; this.now = now
  }
  register(places: Attraction[]) {
    for (const place of places) {
      this.known.delete(place.id)
      if (this.known.size >= 512) this.known.delete(this.known.keys().next().value!)
      this.known.set(place.id, { place: { ...place, distanceMeters: 0 }, until: this.now() + 3600000 })
    }
  }
  async lookup(origin: { lat: number; lon: number }, placeId: string): Promise<BudgetReply<Result>> {
    try {
      const entry = this.known.get(placeId)
      if (!entry || entry.until <= this.now() || !entry.place.categories.some(category => enabledAttractionCategories.some(enabled => enabled === category))
        || distanceMeters(origin, entry.place.coordinates) > ATTRACTION_RADIUS_METERS) {
        throw new ApiFault(400, 'INVALID_INPUT', 'Refresh places before requesting this venue photo.')
      }
      const identity = JSON.stringify([placeId, venueName(entry.place.name), entry.place.state,
        entry.place.coordinates.lat, entry.place.coordinates.lon, entry.place.wikidata ?? ''])
      const cached = this.cache.get(identity)
      if (cached && cached.until > this.now()) return { ok: true, result: cached.result }
      let task = this.running.get(identity)
      if (!task) {
        task = (async () => {
          const details = entry.place.photo ? entry.place : await this.details(entry.place)
          const enriched = (await this.media.enrich([details]))[0]
          const result = { placeId, photo: enriched.photo ?? null }
          this.cache.delete(identity)
          if (this.cache.size >= 256) this.cache.delete(this.cache.keys().next().value!)
          this.cache.set(identity, { result, until: this.now() + (result.photo ? 86400000 : 900000) })
          return result
        })().finally(() => this.running.delete(identity))
        this.running.set(identity, task)
      }
      return { ok: true, result: await task }
    } catch (error) {
      return error instanceof ApiFault ? { ok: false, status: error.status, code: error.code, message: error.message,
        ...(error.retryAfterSeconds ? { retryAfterSeconds: error.retryAfterSeconds } : {}) }
        : { ok: false, status: 503, code: 'SERVICE_UNAVAILABLE', message: 'Venue photo lookup is unavailable.' }
    }
  }
}
