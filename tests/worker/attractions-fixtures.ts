import type { Attraction, AttractionsResponse } from '../../shared/contracts/attractions'
import { resolvedFixture } from './weather-fixtures'

export function attractionFixture(id = 'fixture-museum', overrides: Partial<Attraction> = {}): Attraction {
  return { id, name: 'Fixture Museum', categories: ['museums'], sourceCategories: ['entertainment.museum'], countryCode: 'us', state: 'NJ',
    coordinates: { lat: 40.74, lon: -74.17 }, distanceMeters: 1609.344, address: 'Synthetic address, Newark, NJ', website: 'https://example.org/museum', ...overrides }
}
export function attractionsFixture(): AttractionsResponse {
  return { places: [attractionFixture(),
    attractionFixture('fixture-park', { name: 'Fixture Park', categories: ['parks'], sourceCategories: ['leisure.park'], distanceMeters: 3218.688, address: null, website: null }),
    attractionFixture('fixture-memorial', { name: 'Fixture Memorial', categories: ['parks', 'landmarks'], sourceCategories: ['leisure.park', 'tourism.sights.memorial'], distanceMeters: 4828.032 })],
    meta: { ...resolvedFixture().meta, retrievedAt: new Date().toISOString(), partial: false, coverageLimited: true, radiusMeters: 24140.16, unavailable: [], reasons: ['source_coverage'] } }
}
export function attractionFeature(overrides: Record<string, unknown> = {}) {
  return { properties: { place_id: 'fixture-museum', name: 'Fixture Museum', country_code: 'us', state_code: 'NJ', lat: 40.74, lon: -74.17,
    categories: ['entertainment.museum'], formatted: 'Synthetic address, Newark, NJ', ...overrides } }
}
