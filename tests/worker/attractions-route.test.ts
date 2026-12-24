import { describe, expect, it, vi } from 'vitest'
import { handleRequest } from '../../worker/app'
import { LocationReferences } from '../../worker/security/location-references'
import { attractionsResponseSchema } from '../../shared/contracts/attractions'
import { testOrigin, testSecret } from './location-fixtures'
import { attractionFixture } from './attractions-fixtures'
import type { LocationEnv } from '../../worker/routes/locations'
import type { AttractionsEnv } from '../../worker/routes/attractions'

const assets = { fetch: async () => new Response('asset') }
const post = (body: unknown, headers: Record<string, string> = {}, suffix = '') => new Request(`https://example.test/api/attractions${suffix}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
})
function fixture() {
  const attractions = vi.fn().mockResolvedValue({ ok: true, result: { places: [attractionFixture()], unavailable: [], retrievedAt: new Date().toISOString(), partial: false, coverageLimited: true, reasons: ['source_coverage'] } })
  const unused = vi.fn()
  const env: LocationEnv & AttractionsEnv = { ATTRACTIONS_LOOKUPS_ENABLED: 'true', LOCATION_SIGNING_SECRET: testSecret,
    LOCATION_RATE_LIMITER: { limit: vi.fn().mockResolvedValue({ success: true }) }, GEOAPIFY_BUDGET: { getByName: () => ({ attractions, search: unused, reverse: unused }) } }
  return { env, attractions }
}
describe('attraction API boundary', () => {
  it('passes only a validated selected category and protects the photo route with the same verified origin', async () => {
    const descriptor = (await new LocationReferences(testSecret).issue(testOrigin, 'origin')).reference
    const { env, attractions } = fixture()
    for (const category of ['spas', 'nails']) expect((await handleRequest(post({ descriptor, category }), assets, env)).status).toBe(400)
    expect(attractions).not.toHaveBeenCalled()
    expect((await handleRequest(post({ descriptor, category: 'restaurants' }), assets, env)).status).toBe(200)
    expect(attractions).toHaveBeenCalledWith(testOrigin.place.coordinates, 'restaurants')
    const attractionPhoto = vi.fn().mockResolvedValue({ ok: true, result: { placeId: 'known-venue', photo: null } })
    env.GEOAPIFY_BUDGET = { getByName: () => ({ search: vi.fn(), reverse: vi.fn(), attractionPhoto }) }
    const response = await handleRequest(post({ descriptor, placeId: 'known-venue' }, {}, '/photo'), assets, env)
    expect(response.status).toBe(200); expect(await response.json()).toEqual({ placeId: 'known-venue', photo: null })
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(attractionPhoto).toHaveBeenCalledWith(testOrigin.place.coordinates, 'known-venue')
    attractionPhoto.mockClear()
    for (const request of [post({ descriptor: 'invalid', placeId: 'known-venue' }, {}, '/photo'),
      post({ descriptor, placeId: 'known-venue', url: 'https://example.org' }, {}, '/photo'),
      post({ descriptor, placeId: 'known-venue' }, { Origin: 'https://other.test' }, '/photo'),
      post({ descriptor, placeId: 'known-venue' }, {}, '/photo?location=x')]) {
      expect((await handleRequest(request, assets, env)).status).toBeGreaterThanOrEqual(400)
    }
    expect(attractionPhoto).not.toHaveBeenCalled()
  })
  it('uses the verified origin and returns a validated no-store result with attribution', async () => {
    const descriptor = (await new LocationReferences(testSecret).issue(testOrigin, 'origin')).reference
    const { env, attractions } = fixture(), response = await handleRequest(post({ descriptor }), assets, env)
    expect(response.status).toBe(200)
    const data = attractionsResponseSchema.parse(await response.json())
    expect(attractions).toHaveBeenCalledWith(testOrigin.place.coordinates)
    expect(data.meta).toMatchObject({ radiusMeters: 24140.16, source: { name: 'Geoapify', attribution: 'Powered by Geoapify | © OpenStreetMap contributors' } })
    expect(response.headers.get('Cache-Control')).toBe('no-store')
  })
  it('rejects wrong methods/origins/media, caller coordinates/categories, invalid references and expired origins without provider work', async () => {
    const refs = new LocationReferences(testSecret)
    const option = (await refs.issue(testOrigin, 'option')).reference
    const expired = (await new LocationReferences(testSecret, () => Date.now() - 7201000).issue(testOrigin, 'origin')).reference
    const { env, attractions } = fixture()
    const requests = [post({}), post({ descriptor: 'invalid' }), post({ descriptor: option }), post({ descriptor: expired }),
      post({ descriptor: 'x', coordinates: testOrigin.place.coordinates }), post({ descriptor: 'x', category: 'anything' }),
      post({ descriptor: 'x' }, { Origin: 'https://other.test' }), post({ descriptor: 'x' }, { 'Sec-Fetch-Site': 'cross-site' }),
      post({ descriptor: 'x' }, { 'Content-Type': 'text/plain' }), post({ descriptor: 'x' }, {}, '?location=x'),
      post({ descriptor: 'x'.repeat(9000) }), new Request('https://example.test/api/attractions')]
    expect(await Promise.all(requests.map(async request => (await handleRequest(request, assets, env)).status)))
      .toEqual([400, 400, 400, 410, 400, 400, 403, 403, 415, 400, 413, 405])
    expect(attractions).not.toHaveBeenCalled()
  })
  it('fails closed on disabled/missing configuration and preserves shared cooldown errors', async () => {
    const descriptor = (await new LocationReferences(testSecret).issue(testOrigin, 'origin')).reference
    for (const key of ['ATTRACTIONS_LOOKUPS_ENABLED', 'LOCATION_SIGNING_SECRET', 'LOCATION_RATE_LIMITER', 'GEOAPIFY_BUDGET'] as const) {
      const { env, attractions } = fixture(); delete env[key]
      expect((await handleRequest(post({ descriptor }), assets, env)).status).toBe(503); expect(attractions).not.toHaveBeenCalled()
    }
    const { env, attractions } = fixture()
    attractions.mockResolvedValue({ ok: false, status: 429, code: 'RATE_LIMITED', message: 'Wait.', retryAfterSeconds: 90 })
    const response = await handleRequest(post({ descriptor }), assets, env)
    expect(response.status).toBe(429); expect(response.headers.get('Retry-After')).toBe('90')
  })
})
