import type { Attraction } from '../../../shared/contracts/attractions'

export function attractionLinks(place: Pick<Attraction, 'coordinates'>) {
  // Only a public destination goes to Maps. Never include the selected/device
  // origin, signed descriptor, provider credential or a Geoapify ID as a Google ID.
  const point = `${place.coordinates.lat},${place.coordinates.lon}`
  const map = new URL('https://www.google.com/maps/search/')
  map.searchParams.set('api', '1'); map.searchParams.set('query', point)
  const directions = new URL('https://www.google.com/maps/dir/')
  directions.searchParams.set('api', '1'); directions.searchParams.set('destination', point)
  return { map: map.href, directions: directions.href }
}
