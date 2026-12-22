import { describe, expect, it, vi } from 'vitest'
import { NearbyDiscovery, type CandidatePage } from '../../worker/providers/nearby'
import { ApiFault } from '../../worker/http'
import { distanceMeters } from '../../shared/distance'
import { nearbyPlace } from './nearby-fixtures'
import { testOrigin } from './location-fixtures'
import type { Place } from '../../shared/contracts/location'

const point = testOrigin.place.coordinates
const results = (places: Place[]) => ({ places, partial: false, retrievedAt: '2026-12-21T12:00:00Z' })
function fixture(places: Place[]) {
  const candidates = places.map((place, i) => ({ id: `point-${i}`, coordinates: { lat: place.coordinates.lat, lon: place.coordinates.lon } }))
  const reverse = vi.fn(async (coordinates: typeof point) => results(coordinates === point ? [testOrigin.place] : places.filter(place => place.coordinates === coordinates || (place.coordinates.lat === coordinates.lat && place.coordinates.lon === coordinates.lon)).slice(0, 1)))
  const pages = vi.fn(async (): Promise<CandidatePage> => ({ candidates, partial: false, hasMore: false }))
  let now = Date.parse('2026-12-21T12:00:00Z')
  return { discovery: new NearbyDiscovery({ reverse, candidates: pages }, () => now), reverse, pages, advance: (ms: number) => { now += ms } }
}
describe('canonical nearby discovery', () => {
  it('resolves selected point and Ironbound to the same city boundary, deduplicates, recalculates and sorts', async () => {
    const f = fixture([])
    f.pages.mockResolvedValue({ candidates: [
      { id: 'point-newark', coordinates: { lat: 40.736, lon: -74.17 } },
      { id: 'ironbound', coordinates: { lat: 40.73, lon: -74.16 } },
      { id: 'point-harrison', coordinates: { lat: 40.74, lon: -74.15 } },
      { id: 'other-harrison-feature', coordinates: { lat: 40.741, lon: -74.151 } },
      { id: 'point-kearny', coordinates: { lat: 40.75, lon: -74.14 } },
    ], partial: false, hasMore: false })
    const harrison = nearbyPlace('boundary-harrison', 40.746, -74.156, 'Harrison')
    const kearny = nearbyPlace('boundary-kearny', 40.768, -74.145, 'Kearny')
    f.reverse.mockResolvedValueOnce(results([{ ...testOrigin.place, id: 'boundary-newark' }]))
      .mockResolvedValueOnce(results([{ ...testOrigin.place, id: 'boundary-newark' }]))
      .mockResolvedValueOnce(results([{ ...testOrigin.place, id: 'boundary-newark' }]))
      .mockResolvedValueOnce(results([harrison])).mockResolvedValueOnce(results([harrison])).mockResolvedValueOnce(results([kearny]))
    const reply = await f.discovery.discover(point)
    expect(reply.ok).toBe(true)
    if (!reply.ok) return
    expect(reply.result.cities.map(city => city.place.id)).toEqual(['boundary-harrison', 'boundary-kearny'])
    expect(reply.result.cities[0].distanceMeters).toBeCloseTo(distanceMeters(point, harrison.coordinates), 6)
    expect(reply.result.coverageLimited).toBe(true)
  })
  it('reapplies radius after canonical resolution and retains distinct same-name cities', async () => {
    const f = fixture([])
    f.pages.mockResolvedValue({ candidates: [1, 2, 3].map(i => ({ id: String(i), coordinates: { lat: 40.74 + i * .01, lon: -74.15 } })), partial: false, hasMore: false })
    f.reverse.mockResolvedValueOnce(results([testOrigin.place])).mockResolvedValueOnce(results([nearbyPlace('outside', 42, -74)]))
      .mockResolvedValueOnce(results([nearbyPlace('springfield-a', 40.75, -74.15, 'Springfield')]))
      .mockResolvedValueOnce(results([nearbyPlace('springfield-b', 40.76, -74.15, 'Springfield')]))
    const reply = await f.discovery.discover(point)
    expect(reply.ok && reply.result.cities.map(city => city.place.id)).toEqual(['springfield-a', 'springfield-b'])
  })
  it('limits uncached candidate resolutions to twelve and candidate pages to two', async () => {
    const f = fixture(Array.from({ length: 20 }, (_, i) => nearbyPlace(String(i), 40.74 + i * .001)))
    f.pages.mockImplementation(async () => ({ candidates: Array.from({ length: 20 }, (_, i) => ({ id: String(i), coordinates: { lat: 40.74 + i * .001, lon: -74.15 } })), partial: false, hasMore: true }))
    const reply = await f.discovery.discover(point)
    expect(f.reverse).toHaveBeenCalledTimes(13)
    expect(reply.ok && reply.result.reasons).toContain('lookup_limit')
    expect(reply.ok && reply.result.cities).toHaveLength(5)
    const second = fixture([]); second.pages.mockResolvedValue({ candidates: [], partial: false, hasMore: true })
    const limited = await second.discovery.discover(point)
    expect(second.pages).toHaveBeenCalledTimes(2)
    expect(limited.ok && limited.result.reasons).toContain('candidate_limit')
  })
  it('caches only public candidate mappings and expires them after 24 hours', async () => {
    const f = fixture([nearbyPlace('Harrison')])
    await f.discovery.discover(point); await f.discovery.discover(point)
    expect(f.reverse).toHaveBeenCalledTimes(3) // Selected origin is verified on every discovery.
    f.advance(86400001); await f.discovery.discover(point)
    expect(f.reverse).toHaveBeenCalledTimes(5)
  })
  it('retains verified cities after a provider failure/cooldown and stops further calls', async () => {
    const f = fixture([nearbyPlace('Harrison'), nearbyPlace('Kearny', 40.76)])
    f.reverse.mockResolvedValueOnce(results([testOrigin.place])).mockResolvedValueOnce(results([nearbyPlace('Harrison')]))
      .mockRejectedValueOnce(new ApiFault(429, 'RATE_LIMITED', 'Wait.', 60))
    const reply = await f.discovery.discover(point)
    expect(reply.ok && reply.result).toMatchObject({ cities: [{ place: { city: 'Harrison' } }], partial: true, retryAfterSeconds: 60, reasons: ['source_coverage', 'rate_limited'] })
    expect(f.reverse).toHaveBeenCalledTimes(3)
  })
  it('stops at the 15-second deadline without authorizing additional lookups', async () => {
    const f = fixture([nearbyPlace('Harrison')])
    f.pages.mockImplementation(async () => { f.advance(15000); return { candidates: [{ id: 'one', coordinates: point }], partial: false, hasMore: true } })
    const reply = await f.discovery.discover(point)
    expect(reply.ok && reply.result.reasons).toContain('deadline')
    expect(f.reverse).toHaveBeenCalledTimes(1)
  })
  it('does not invent results for a sparse area or proceed without a verified selected city', async () => {
    const f = fixture([])
    expect(await f.discovery.discover(point)).toMatchObject({ ok: true, result: { cities: [], coverageLimited: true } })
    f.reverse.mockResolvedValueOnce(results([]))
    expect(await f.discovery.discover(point)).toMatchObject({ ok: false, status: 502 })
    expect(f.pages).toHaveBeenCalledTimes(1)
  })
  it.each([
    ['AK', 61.218, -149.9, 'America/Anchorage'], ['HI', 21.31, -157.85, 'Pacific/Honolulu'], ['DC', 38.9, -77.04, 'America/New_York'],
  ] as const)('supports canonical %s cities and their own time zones', async (state, lat, lon, timeZone) => {
    const origin = { lat, lon }, city = { ...nearbyPlace('nearby', lat + .02, lon), state, timeZone }
    const reverse = vi.fn().mockResolvedValueOnce(results([{ ...city, id: 'selected' }])).mockResolvedValueOnce(results([city]))
    const discovery = new NearbyDiscovery({ reverse, candidates: async () => ({ candidates: [{ id: 'point', coordinates: city.coordinates }], partial: false, hasMore: false }) })
    expect(await discovery.discover(origin)).toMatchObject({ ok: true, result: { cities: [{ place: { state, timeZone } }] } })
  })
})
