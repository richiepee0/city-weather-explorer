import { describe, expect, it, vi } from 'vitest'
import { AttractionsDiscovery } from '../../worker/providers/attractions'
import { ApiFault } from '../../worker/http'
import { attractionFixture } from './attractions-fixtures'
import { testOrigin } from './location-fixtures'

const origin = testOrigin.place.coordinates
describe('bounded category discovery', () => {
  it('queries four categories, deduplicates by provider identity and preserves category union', async () => {
    const category = vi.fn(async (_origin, group) => ({ places: group === 'museums' ? [attractionFixture()]
      : group === 'parks' ? [attractionFixture('different-id', { name: 'Fixture Museum', distanceMeters: 2000, coordinates: { lat: 40.76, lon: -74.17 }, categories: ['parks'], sourceCategories: ['leisure.park'] })]
        : [attractionFixture('fixture-museum', { categories: ['landmarks'], sourceCategories: ['tourism.sights.building'] })], partial: false, limited: false }))
    const result = await new AttractionsDiscovery(category).discover(origin)
    expect(category.mock.calls.map(call => call[1])).toEqual(['museums', 'parks', 'landmarks', 'zoos'])
    expect(result.ok && result.result.places).toHaveLength(2)
    expect(result.ok && result.result.places[0]).toMatchObject({ id: 'fixture-museum', categories: ['museums', 'landmarks'], sourceCategories: ['entertainment.museum', 'tourism.sights.building'] })
  })
  it('retains available categories on failure and distinguishes all-empty from all-failed', async () => {
    const category = vi.fn().mockResolvedValueOnce({ places: [attractionFixture()], partial: false, limited: false })
      .mockRejectedValueOnce(new ApiFault(502, 'PROVIDER_UNAVAILABLE', 'Parks unavailable.')).mockResolvedValue({ places: [], partial: false, limited: false })
    const result = await new AttractionsDiscovery(category).discover(origin)
    expect(result.ok && result.result).toMatchObject({ partial: true, unavailable: ['parks'], places: [{ id: 'fixture-museum' }] })
    expect(await new AttractionsDiscovery(async () => ({ places: [], partial: false, limited: false })).discover(origin)).toMatchObject({ ok: true, result: { places: [], unavailable: [], partial: false } })
    expect(await new AttractionsDiscovery(async () => { throw new ApiFault(502, 'PROVIDER_UNAVAILABLE', 'Unavailable.') }).discover(origin)).toMatchObject({ ok: false, status: 502 })
  })
  it('stops after provider throttling, preserves prior places and carries retry guidance', async () => {
    const category = vi.fn().mockResolvedValueOnce({ places: [attractionFixture()], partial: false, limited: false })
      .mockRejectedValueOnce(new ApiFault(429, 'RATE_LIMITED', 'Wait.', 60))
    const result = await new AttractionsDiscovery(category).discover(origin)
    expect(category).toHaveBeenCalledTimes(2)
    expect(result.ok && result.result).toMatchObject({ partial: true, unavailable: ['parks', 'landmarks', 'zoos'], retryAfterSeconds: 60, places: [{ id: 'fixture-museum' }] })
    const all = vi.fn().mockRejectedValue(new ApiFault(429, 'RATE_LIMITED', 'Wait.', 120))
    expect(await new AttractionsDiscovery(all).discover(origin)).toMatchObject({ ok: false, status: 429, retryAfterSeconds: 120 })
    expect(all).toHaveBeenCalledTimes(1)
  })
  it('does not start another category after the shared deadline', async () => {
    let now = Date.parse('2026-12-21T12:00:00Z')
    const category = vi.fn(async () => { now += 15000; return { places: [attractionFixture()], partial: false, limited: true } })
    const result = await new AttractionsDiscovery(category, () => now).discover(origin)
    expect(category).toHaveBeenCalledTimes(1)
    expect(result.ok && result.result).toMatchObject({ partial: true, unavailable: ['parks', 'landmarks', 'zoos'], reasons: ['source_coverage', 'result_limit', 'deadline'] })
  })
})
