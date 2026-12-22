import type { Place, LocationResolveResponse } from '../../shared/contracts/location'
import type { NearbyResponse } from '../../shared/contracts/nearby'
import { resolvedFixture } from './weather-fixtures'
import { testOrigin } from './location-fixtures'

export const nearbyPlace = (id: string, lat = 40.75, lon = -74.15, city = id): Place => ({ ...testOrigin.place, id, city, label: `${city}, NJ`, coordinates: { lat, lon } })
export function nearbyFixture(): NearbyResponse {
  const cities = ['Harrison', 'Kearny'].map((name, index) => {
    const selection: LocationResolveResponse = resolvedFixture(`${name}, NJ`)
    selection.location.place = nearbyPlace(name, 40.75 + index * .01, -74.15)
    selection.descriptor = `fixture-${name}`
    return { selection, distanceMeters: 1609.344 * (index + 1) }
  })
  return { cities, meta: { ...resolvedFixture().meta, partial: false, coverageLimited: true, radiusMeters: 48280.32, reasons: ['source_coverage'] } }
}
