import { attractionCategories, type Attraction } from './contracts/attractions'
import { distanceMeters } from './distance'

// Fixed code-point comparisons keep ties independent of runtime locale and input order.
export const compareText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0
export const venueName = (value: string) => value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/&/gu, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/^the /u, '')
const recordKey = (place: Attraction) => JSON.stringify([place.name, place.state, place.coordinates.lat, place.coordinates.lon,
  place.address, place.website, [...place.categories].sort(compareText), [...place.sourceCategories].sort(compareText),
  place.wikidata ?? '', place.wikipedia ?? '', place.commonsFile ?? '', place.photo ? [place.photo.url, place.photo.pageUrl, place.photo.author, place.photo.license, place.photo.licenseUrl] : null])
const order = (a: Attraction, b: Attraction) => a.distanceMeters - b.distanceMeters || compareText(a.id, b.id) || compareText(recordKey(a), recordKey(b))
function sameVenue(a: Attraction, b: Attraction) {
  if (a.state !== b.state) return false
  const gap = distanceMeters(a.coordinates, b.coordinates)
  if (a.wikidata && b.wikidata && a.wikidata !== b.wikidata) return false
  if (a.id === b.id) return gap <= 100
  if (a.wikidata && b.wikidata) return a.wikidata === b.wikidata && gap <= 1000
  // A shared name alone is insufficient. Nearby matching names represent common
  // node/building/boundary duplicates; farther records also need the same address.
  if (!venueName(a.name) || venueName(a.name) !== venueName(b.name)) return false
  return gap <= 150 || (gap <= 1000 && a.address !== null && b.address !== null && venueName(a.address) === venueName(b.address))
}
function merge(members: Attraction[]): Attraction {
  const sorted = [...members].sort(order), first = sorted[0]
  return { ...first, categories: attractionCategories.filter(category => sorted.some(place => place.categories.includes(category))),
    sourceCategories: [...new Set(sorted.flatMap(place => place.sourceCategories))].sort(compareText),
    address: sorted.find(place => place.address)?.address ?? null, website: sorted.find(place => place.website)?.website ?? null,
    ...(sorted.find(place => place.wikidata)?.wikidata ? { wikidata: sorted.find(place => place.wikidata)!.wikidata } : {}),
    ...(sorted.find(place => place.wikipedia)?.wikipedia ? { wikipedia: sorted.find(place => place.wikipedia)!.wikipedia } : {}),
    ...(sorted.find(place => place.commonsFile)?.commonsFile ? { commonsFile: sorted.find(place => place.commonsFile)!.commonsFile } : {}),
    ...(sorted.find(place => place.photo)?.photo ? { photo: sorted.find(place => place.photo)!.photo } : {}) }
}
export function uniqueAttractions(input: readonly Attraction[]) {
  const identities = new Map<string, Attraction[]>(); let conflict = false
  for (const place of [...input].sort(order)) {
    const previous = identities.get(place.id)
    if (!previous) identities.set(place.id, [place])
    else if (previous.every(member => sameVenue(member, place))) previous.push(place)
    else conflict = true // A contradictory provider ID must not create two cards.
  }
  const groups: Attraction[][] = []
  for (const place of [...identities.values()].map(merge).sort(order)) {
    // Complete-link grouping prevents A→B→C proximity chains swallowing distinct sites.
    const group = groups.find(members => members.every(member => sameVenue(member, place)))
    if (group) group.push(place); else groups.push([place])
  }
  return { places: groups.map(merge).sort(order), conflict }
}
