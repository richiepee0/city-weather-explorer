import { describe, expect, it, vi } from 'vitest'
import { handleRequest } from '../../worker/app'
import { LocationReferences } from '../../worker/security/location-references'
import { nearbyResponseSchema } from '../../shared/contracts/nearby'
import { testOrigin, testSecret } from './location-fixtures'
import { nearbyPlace } from './nearby-fixtures'
import type { LocationEnv } from '../../worker/routes/locations'
import type { NearbyEnv } from '../../worker/routes/nearby'

const assets = { fetch: async () => new Response('asset') }
const post = (body: unknown, headers: Record<string, string> = {}, suffix = '') => new Request(`https://example.test/api/nearby-cities${suffix}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
})
function settings() {
  const nearby = vi.fn().mockResolvedValue({ ok: true, result: { cities: [{ place: nearbyPlace('Harrison'), distanceMeters: 1800 }],
    retrievedAt: new Date().toISOString(), partial: false, coverageLimited: true, reasons: ['source_coverage'] } })
  const unused = vi.fn()
  const env: LocationEnv & NearbyEnv = { NEARBY_LOOKUPS_ENABLED: 'true', LOCATION_SIGNING_SECRET: testSecret,
    LOCATION_RATE_LIMITER: { limit: vi.fn().mockResolvedValue({ success: true }) }, GEOAPIFY_BUDGET: { getByName: () => ({ nearby, search: unused, reverse: unused }) } }
  return { env, nearby }
}
describe('nearby API boundary', () => {
  it('uses verified origin, issues selectable city descriptors and returns no-store metadata', async () => {
    const refs = new LocationReferences(testSecret), descriptor = (await refs.issue(testOrigin, 'origin')).reference
    const { env, nearby } = settings()
    const response = await handleRequest(post({ descriptor }), assets, env)
    expect(response.status).toBe(200)
    const result = nearbyResponseSchema.parse(await response.json())
    expect(nearby).toHaveBeenCalledWith(testOrigin.place.coordinates)
    expect(await refs.verify(result.cities[0].selection.descriptor, 'origin')).toMatchObject({ kind: 'city', place: { city: 'Harrison' } })
    expect(result.meta).toMatchObject({ coverageLimited: true, radiusMeters: 48280.32, source: { name: 'Geoapify' } })
    expect(response.headers.get('Cache-Control')).toBe('no-store')
  })
  it('rejects missing/extra input, option references, expired origins, wrong origins and methods without discovery', async () => {
    const refs = new LocationReferences(testSecret), option = (await refs.issue(testOrigin, 'option')).reference
    const old = (await new LocationReferences(testSecret, () => Date.now() - 7201000).issue(testOrigin, 'origin')).reference
    const { env, nearby } = settings()
    const cases = [post({}), post({ descriptor: option }), post({ descriptor: old }), post({ descriptor: 'x', coordinates: testOrigin.place.coordinates }),
      post({ descriptor: 'x' }, { Origin: 'https://elsewhere.test' }), post({ descriptor: 'x' }, {}, '?location=x'), new Request('https://example.test/api/nearby-cities')]
    const statuses = await Promise.all(cases.map(async request => (await handleRequest(request, assets, env)).status))
    expect(statuses).toEqual([400, 400, 410, 400, 403, 400, 405]); expect(nearby).not.toHaveBeenCalled()
  })
  it('fails closed with disabled/missing dependencies and propagates shared-budget cooldowns', async () => {
    const descriptor = (await new LocationReferences(testSecret).issue(testOrigin, 'origin')).reference
    for (const key of ['NEARBY_LOOKUPS_ENABLED', 'LOCATION_SIGNING_SECRET', 'LOCATION_RATE_LIMITER', 'GEOAPIFY_BUDGET'] as const) {
      const { env, nearby } = settings(); delete env[key]
      expect((await handleRequest(post({ descriptor }), assets, env)).status).toBe(503)
      expect(nearby).not.toHaveBeenCalled()
    }
    const { env, nearby } = settings()
    nearby.mockResolvedValue({ ok: false, status: 429, code: 'RATE_LIMITED', message: 'Wait.', retryAfterSeconds: 60 })
    const limited = await handleRequest(post({ descriptor }), assets, env)
    expect(limited.status).toBe(429); expect(limited.headers.get('Retry-After')).toBe('60')
  })
})
