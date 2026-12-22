import { attractionCategories, type Attraction, type AttractionCategory, type AttractionsData } from '../../shared/contracts/attractions'
import { ApiFault } from '../http'
import type { AttractionPage } from './attraction-places'
import { distanceMeters } from '../../shared/distance'

export type AttractionsReply = { ok: true; result: AttractionsData } | {
  ok: false; status: number; code: ApiFault['code']; message: string; retryAfterSeconds?: number
}
export class AttractionsDiscovery {
  private readonly category: (origin: { lat: number; lon: number }, category: AttractionCategory, deadline: number) => Promise<AttractionPage>
  private readonly now: () => number
  constructor(category: AttractionsDiscovery['category'], now = Date.now) { this.category = category; this.now = now }
  async discover(origin: { lat: number; lon: number }): Promise<AttractionsReply> {
    const deadline = this.now() + 15000, places = new Map<string, Attraction>()
    const unavailable: AttractionCategory[] = [], errors: ApiFault[] = []
    const reasons = new Set<AttractionsData['reasons'][number]>(['source_coverage'])
    let completed = 0, partial = false
    for (const category of attractionCategories) {
      try {
        if (errors.some(error => error.status === 429)) { unavailable.push(category); continue }
        if (this.now() >= deadline) throw new ApiFault(504, 'PROVIDER_TIMEOUT', 'Attraction discovery reached its time limit.')
        const page = await this.category(origin, category, deadline)
        completed++
        if (page.partial) { partial = true; reasons.add('invalid_items') }
        if (page.limited) reasons.add('result_limit')
        for (const place of page.places) {
          const previous = places.get(place.id)
          if (!previous) places.set(place.id, place)
          else if (previous.state !== place.state || distanceMeters(previous.coordinates, place.coordinates) > 100) {
            partial = true; reasons.add('invalid_items')
          } else places.set(place.id, { ...previous, categories: [...new Set([...previous.categories, ...place.categories])],
            sourceCategories: [...new Set([...previous.sourceCategories, ...place.sourceCategories])],
            address: previous.address ?? place.address, website: previous.website ?? place.website })
        }
      } catch (error) {
        const fault = error instanceof ApiFault ? error : new ApiFault(503, 'SERVICE_UNAVAILABLE', 'Attractions are temporarily unavailable.')
        errors.push(fault); unavailable.push(category); partial = true
        reasons.add(fault.status === 429 ? 'rate_limited' : fault.status === 504 ? 'deadline' : 'category_failure')
      }
    }
    const primary = errors.find(error => error.status === 429) ?? errors[0]
    if (!completed && primary) return { ok: false, status: primary.status, code: primary.code, message: primary.message, retryAfterSeconds: primary.retryAfterSeconds }
    const retryAfterSeconds = errors.reduce((max, error) => Math.max(max, error.retryAfterSeconds ?? 0), 0)
    return { ok: true, result: { places: [...places.values()].sort((a, b) => a.distanceMeters - b.distanceMeters || a.id.localeCompare(b.id)),
      unavailable, partial, coverageLimited: true, reasons: [...reasons], retrievedAt: new Date(this.now()).toISOString(),
      ...(retryAfterSeconds ? { retryAfterSeconds } : {}) } }
  }
}
