import type { Place } from './contracts/location'
import type { Units } from './weather'

export function distanceMeters(a: Place['coordinates'], b: Place['coordinates']) {
  const radians = Math.PI / 180
  const dLat = (b.lat - a.lat) * radians, dLon = (b.lon - a.lon) * radians
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * radians) * Math.cos(b.lat * radians) * Math.sin(dLon / 2) ** 2
  return 6371008.8 * 2 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, h))))
}
export function distanceLabel(meters: number, units: Units) {
  return `${(meters / (units === 'imperial' ? 1609.344 : 1000)).toFixed(1)} ${units === 'imperial' ? 'mi' : 'km'}`
}
