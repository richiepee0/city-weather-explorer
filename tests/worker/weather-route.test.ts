import { afterEach, describe, expect, it, vi } from 'vitest'
import { handleRequest } from '../../worker/app'
import { LocationReferences } from '../../worker/security/location-references'
import { WEATHER_BUDGET_NAME } from '../../worker/providers/weather-budget'
import type { WeatherEnv } from '../../worker/routes/weather'
import { testOrigin, testSecret } from './location-fixtures'
import { weatherDataFixture } from './weather-fixtures'
const assets = { fetch: vi.fn() }
function setup() {
  const lookup = vi.fn().mockResolvedValue({ ok: true, result: weatherDataFixture() })
  const settings: WeatherEnv = { WEATHER_LOOKUPS_ENABLED: 'true', LOCATION_SIGNING_SECRET: testSecret,
    LOCATION_RATE_LIMITER: { limit: vi.fn().mockResolvedValue({ success: true }) },
    WEATHER_BUDGET: { getByName: name => { expect(name).toBe(WEATHER_BUDGET_NAME); return { weather: lookup } } } }
  return { settings, lookup }
}
const post = (body: unknown, headers: Record<string, string> = {}) => new Request('https://example.test/api/weather', {
  method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://example.test', ...headers }, body: JSON.stringify(body),
})
const descriptor = async () => (await new LocationReferences(testSecret).issue(testOrigin, 'origin')).reference
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })
describe('weather route', () => {
  it('negotiates hourly feels-like without adding fields to strict legacy hourly responses', async () => {
    const { settings, lookup } = setup(), data = weatherDataFixture()
    data.hourly = data.hourly.map(hour => ({ ...hour, feelsLikeC: 8 }))
    lookup.mockResolvedValue({ ok: true, result: data })
    const reference = await descriptor()
    const old = await handleRequest(post({ descriptor: reference, scope: 'full' }), assets, settings)
    expect((await old.json()).hourly[0]).not.toHaveProperty('feelsLikeC')
    const enhanced = await handleRequest(post({ descriptor: reference, scope: 'full', hourlyFeelsLike: true }), assets, settings)
    expect((await enhanced.json()).hourly[0].feelsLikeC).toBe(8)
    expect(lookup).toHaveBeenLastCalledWith({ coordinates: testOrigin.place.coordinates, timeZone: testOrigin.place.timeZone, scope: 'full', hourlyFeelsLike: true })
    lookup.mockClear()
    expect((await handleRequest(post({ descriptor: reference, scope: 'current', hourlyFeelsLike: true }), assets, settings)).status).toBe(400)
    expect(lookup).not.toHaveBeenCalled()
  })
  it('verifies a signed origin and sends only verified coordinates, zone and scope to the coordinator', async () => {
    const { settings, lookup } = setup()
    const response = await handleRequest(post({ descriptor: await descriptor(), scope: 'full' }), assets, settings)
    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(lookup).toHaveBeenCalledWith({ coordinates: testOrigin.place.coordinates, timeZone: testOrigin.place.timeZone, scope: 'full' })
    const body = await response.json()
    expect(body.current.temperatureC).toBe(10)
    expect(body.requestId).toMatch(/^[a-f0-9-]{36}$/u)
    expect(JSON.stringify(body)).not.toContain(testSecret)
  })
  it('supports current-only responses', async () => {
    const { settings, lookup } = setup()
    lookup.mockResolvedValue({ ok: true, result: { ...weatherDataFixture(), scope: 'current', hourly: [] } })
    const response = await handleRequest(post({ descriptor: await descriptor(), scope: 'current' }), assets, settings)
    expect(response.status).toBe(200)
    expect((await response.json()).hourly).toEqual([])
  })
  it.each(['WEATHER_BUDGET', 'LOCATION_SIGNING_SECRET', 'LOCATION_RATE_LIMITER'] as const)('fails closed with missing %s', async name => {
    const { settings, lookup } = setup(); delete settings[name]
    const response = await handleRequest(post({ descriptor: await descriptor() }), assets, settings)
    expect(response.status).toBe(503)
    expect(lookup).not.toHaveBeenCalled()
  })
  it('keeps default production weather disabled', async () => {
    expect((await handleRequest(post({ descriptor: await descriptor() }), assets)).status).toBe(503)
  })
  it('rejects malformed inputs and caller-supplied coordinates/provider URLs without lookup', async () => {
    const { settings, lookup } = setup()
    for (const body of [{ descriptor: '' }, { descriptor: 'x', scope: 'all' }, { descriptor: 'x', coordinates: { lat: 0, lon: 0 } }, { descriptor: 'x', url: 'https://other.test' }]) {
      expect((await handleRequest(post(body), assets, settings)).status).toBe(400)
    }
    expect(lookup).not.toHaveBeenCalled()
  })
  it('rejects cross-origin, query-string, method and media violations', async () => {
    const { settings, lookup } = setup()
    const valid = await descriptor()
    expect((await handleRequest(post({ descriptor: valid }, { Origin: 'https://other.test' }), assets, settings)).status).toBe(403)
    expect((await handleRequest(post({ descriptor: valid }, { 'Content-Type': 'text/plain' }), assets, settings)).status).toBe(415)
    expect((await handleRequest(new Request('https://example.test/api/weather?descriptor=example', { method: 'POST' }), assets, settings)).status).toBe(400)
    expect((await handleRequest(new Request('https://example.test/api/weather'), assets, settings)).status).toBe(405)
    expect(lookup).not.toHaveBeenCalled()
  })
  it('rejects option-purpose and expired references before any outbound work', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-21T12:00Z'))
    const references = new LocationReferences(testSecret)
    const option = await references.issue(testOrigin, 'option')
    const old = await references.issue(testOrigin, 'origin')
    const { settings, lookup } = setup()
    expect((await handleRequest(post({ descriptor: option.reference }), assets, settings)).status).toBe(400)
    vi.setSystemTime(new Date('2026-12-21T14:00:01Z'))
    const response = await handleRequest(post({ descriptor: old.reference }), assets, settings)
    expect(response.status).toBe(410)
    expect((await response.json()).error.code).toBe('LOCATION_EXPIRED')
    expect(lookup).not.toHaveBeenCalled()
  })
  it('preserves Retry-After and sanitizes coordinator failures', async () => {
    const { settings, lookup } = setup()
    lookup.mockResolvedValueOnce({ ok: false, status: 429, code: 'RATE_LIMITED', message: 'Weather is limited.', retryAfterSeconds: 60 })
    const input = { descriptor: await descriptor() }
    const limited = await handleRequest(post(input), assets, settings)
    expect(limited.status).toBe(429)
    expect(limited.headers.get('Retry-After')).toBe('60')
    lookup.mockRejectedValueOnce(new Error('https://upstream.test/?private=coordinates'))
    const failed = await handleRequest(post(input), assets, settings)
    expect(failed.status).toBe(503)
    expect(await failed.text()).not.toContain('coordinates')
  })
  it('rejects excessive body size and malformed coordinator output', async () => {
    const { settings, lookup } = setup()
    expect((await handleRequest(post({ descriptor: 'x'.repeat(9000) }), assets, settings)).status).toBe(413)
    lookup.mockResolvedValue({ ok: true, result: { ...weatherDataFixture(), timeZone: 'America/Los_Angeles' } })
    expect((await handleRequest(post({ descriptor: await descriptor() }), assets, settings)).status).toBe(502)
  })
})
