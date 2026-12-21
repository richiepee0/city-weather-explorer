import { afterEach, describe, expect, it, vi } from 'vitest'
import { handleRequest } from '../../worker/app'
import { locationSearchResponseSchema, locationResolveResponseSchema } from '../../shared/contracts'
import { LocationReferences } from '../../worker/security/location-references'
import type { LocationEnv } from '../../worker/routes/locations'
import { providerPlace, testSecret, testApiKey, testOrigin } from './location-fixtures'
import { Geoapify } from '../../worker/providers/geoapify'
import { ApiFault } from '../../worker/http'
import { GEOAPIFY_BUDGET_NAME, type BudgetReply } from '../../worker/providers/geoapify-budget'

const assets = { fetch: vi.fn() }
const env = (): LocationEnv => ({ UPSTREAM_LOOKUPS_ENABLED: 'true', GEOAPIFY_API_KEY: testApiKey,
  GEOAPIFY_BUDGET: { getByName: name => {
    expect(name).toBe(GEOAPIFY_BUDGET_NAME)
    const provider = new Geoapify(testApiKey)
    const reply = async (call: () => ReturnType<Geoapify['search']>): Promise<BudgetReply> => {
      try { return { ok: true, result: await call() } }
      catch (error) {
        if (!(error instanceof ApiFault)) throw error
        return { ok: false, status: error.status, code: error.code, message: error.message, retryAfterSeconds: error.retryAfterSeconds }
      }
    }
    return { search: input => reply(() => provider.search(input)), reverse: coordinates => reply(() => provider.reverse(coordinates)) }
  } },
  LOCATION_SIGNING_SECRET: testSecret, LOCATION_RATE_LIMITER: { limit: vi.fn().mockResolvedValue({ success: true }) } })
const post = (route: string, body: unknown, headers: Record<string, string> = {}) => new Request(`https://example.test/api/locations/${route}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://example.test', ...headers }, body: JSON.stringify(body),
})
function provider(records = [providerPlace()]) {
  return vi.stubGlobal('fetch', vi.fn().mockImplementation(() => Promise.resolve(Response.json({ results: records }))))
}
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers() })

describe('location route contracts', () => {
  it('returns distinguishable signed city options, then resolves without a second provider lookup', async () => {
    provider([providerPlace(), providerPlace({ place_id: 'fixture-newark-de', state_code: 'DE' })])
    const response = await handleRequest(post('search', { type: 'city', query: 'Newark' }), assets, env())
    expect(response.status).toBe(200)
    const data = locationSearchResponseSchema.parse(await response.json())
    expect(data.options.map(option => option.origin.place.label)).toEqual(['Newark, NJ', 'Newark, DE'])
    const resolved = await handleRequest(post('resolve', { source: 'option', optionRef: data.options[0].reference }), assets, env())
    const selection = locationResolveResponseSchema.parse(await resolved.json())
    expect(selection.location).toEqual(data.options[0].origin)
    expect(selection.meta.retrievedAt).toBe(data.meta.retrievedAt)
    expect(await new LocationReferences(testSecret).verify(selection.descriptor, 'origin')).toEqual(selection.location)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(assets.fetch).not.toHaveBeenCalled()
  })
  it('preserves ZIP zeros and rejects fuzzy postcode alternatives', async () => {
    provider([providerPlace({ postcode: '07102', result_type: 'postcode' }),
      providerPlace({ place_id: 'wrong-postcode', postcode: '07103', result_type: 'postcode' })])
    const response = await handleRequest(post('search', { type: 'zip', query: '07102' }), assets, env())
    const data = locationSearchResponseSchema.parse(await response.json())
    expect(data.options).toHaveLength(1)
    expect(data.options[0].origin.place).toMatchObject({ postcode: '07102', label: 'Newark, NJ 07102' })
    const [url] = vi.mocked(fetch).mock.calls[0]
    expect(new URL(String(url)).searchParams.get('postcode')).toBe('07102')
  })
  it('returns an empty success for an unmatched ZIP instead of selecting another ZIP', async () => {
    provider([providerPlace({ postcode: '07103', result_type: 'postcode' })])
    const response = await handleRequest(post('search', { type: 'zip', query: '07102' }), assets, env())
    expect(locationSearchResponseSchema.parse(await response.json()).options).toEqual([])
  })
  it.each(['AK', 'HI', 'DC'])('accepts supported state %s', async state => {
    provider([providerPlace({ state_code: state })])
    const response = await handleRequest(post('search', { type: 'city', query: 'Example' }), assets, env())
    expect(locationSearchResponseSchema.parse(await response.json()).options[0].origin.place.state).toBe(state)
  })
  it.each([{ country_code: 'ca' }, { state_code: 'PR' }, { result_type: 'suburb' }])('excludes unsupported coverage/type %j', async overrides => {
    provider([providerPlace(overrides)])
    const response = await handleRequest(post('search', { type: 'city', query: 'Example' }), assets, env())
    expect(locationSearchResponseSchema.parse(await response.json()).options).toEqual([])
  })
  it('retains the device coordinates while taking only a city label from reverse lookup', async () => {
    provider()
    const coordinates = { lat: 40.74, lon: -74.17 }
    const response = await handleRequest(post('resolve', { source: 'device', coordinates }), assets, env())
    const data = locationResolveResponseSchema.parse(await response.json())
    expect(data.location).toMatchObject({ kind: 'device', place: { city: 'Newark', coordinates } })
    expect(new URL(String(vi.mocked(fetch).mock.calls[0][0])).searchParams.get('type')).toBe('city')
  })
  it('returns a recoverable error for a device origin outside supported coverage', async () => {
    provider([providerPlace({ state_code: 'PR' })])
    const response = await handleRequest(post('resolve', { source: 'device', coordinates: { lat: 18, lon: -66 } }), assets, env())
    expect(response.status).toBe(422)
    expect(await response.json()).toMatchObject({ error: { code: 'UNSUPPORTED_LOCATION' } })
  })
  it.each([
    { type: 'zip', query: 7102 }, { type: 'zip', query: '7102' }, { type: 'zip', query: '07102-1234' },
    { type: 'city', query: '' }, { type: 'city', query: 'A'.repeat(101) },
    { type: 'city', query: 'New\u0000ark' }, { type: 'city', query: 'Newark', url: 'https://evil.test' },
  ])('rejects invalid search input without spending credits: %j', async input => {
    vi.stubGlobal('fetch', vi.fn())
    const response = await handleRequest(post('search', input), assets, env())
    expect(response.status).toBe(400)
    expect(fetch).not.toHaveBeenCalled()
  })
  it.each([{ lat: 91, lon: 0 }, { lat: 0, lon: -181 }, { lat: '40', lon: 0 }])('rejects invalid coordinates %j', async coordinates => {
    vi.stubGlobal('fetch', vi.fn())
    const response = await handleRequest(post('resolve', { source: 'device', coordinates }), assets, env())
    expect(response.status).toBe(400)
    expect(fetch).not.toHaveBeenCalled()
  })
  it('renews an expired signed origin once per request without needing a fresh GPS reading', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-18T12:00:00Z'))
    const references = new LocationReferences(testSecret)
    const old = await references.issue({ ...testOrigin, kind: 'device' }, 'origin')
    vi.setSystemTime(new Date('2026-12-18T14:00:01Z'))
    provider()
    const response = await handleRequest(post('resolve', { source: 'renewal', descriptor: old.reference }), assets, env())
    const data = locationResolveResponseSchema.parse(await response.json())
    expect(data.location.place.coordinates).toEqual(testOrigin.place.coordinates)
    expect(await references.verify(data.descriptor, 'origin')).toEqual(data.location)
    expect(fetch).toHaveBeenCalledTimes(1)
  })
  it('does not silently relabel a renewed location when the provider changes cities', async () => {
    const descriptor = await new LocationReferences(testSecret).issue(testOrigin, 'origin')
    provider([providerPlace({ city: 'Other City' })])
    const response = await handleRequest(post('resolve', { source: 'renewal', descriptor: descriptor.reference }), assets, env())
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ error: { code: 'LOCATION_RENEWAL_FAILED' } })
  })
})

describe('location request boundary', () => {
  it('keeps lookups disabled by default', async () => {
    vi.stubGlobal('fetch', vi.fn())
    const response = await handleRequest(post('search', { type: 'city', query: 'Newark' }), assets)
    expect(response.status).toBe(503)
    expect(fetch).not.toHaveBeenCalled()
  })
  it.each(['GEOAPIFY_API_KEY', 'LOCATION_SIGNING_SECRET', 'LOCATION_RATE_LIMITER', 'GEOAPIFY_BUDGET'] as const)('fails closed with missing %s', async key => {
    vi.stubGlobal('fetch', vi.fn())
    const settings = env(); delete settings[key]
    const response = await handleRequest(post('search', { type: 'city', query: 'Newark' }), assets, settings)
    expect(response.status).toBe(503)
    expect(fetch).not.toHaveBeenCalled()
  })
  it('uses a short-lived hashed limiter key without passing an IP address to the binding', async () => {
    vi.stubGlobal('fetch', vi.fn())
    const limiter = vi.fn().mockResolvedValue({ success: false })
    const response = await handleRequest(post('search', { type: 'city', query: 'Newark' }, { 'CF-Connecting-IP': '192.0.2.1' }), assets,
      { ...env(), LOCATION_RATE_LIMITER: { limit: limiter } })
    expect(response.status).toBe(429)
    expect(response.headers.get('Retry-After')).toBe('60')
    expect(limiter.mock.calls[0][0].key).toMatch(/^[a-f0-9]{64}$/u)
    expect(fetch).not.toHaveBeenCalled()
  })
  it('fails closed when the limiter binding itself fails', async () => {
    vi.stubGlobal('fetch', vi.fn())
    const response = await handleRequest(post('search', { type: 'city', query: 'Newark' }), assets,
      { ...env(), LOCATION_RATE_LIMITER: { limit: vi.fn().mockRejectedValue(new Error('binding unavailable')) } })
    expect(response.status).toBe(503)
    expect(fetch).not.toHaveBeenCalled()
  })
  it('fails closed when the shared budget cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn())
    const settings = env()
    settings.GEOAPIFY_BUDGET = { getByName: () => { throw new Error('Budget unavailable') } }
    const response = await handleRequest(post('search', { type: 'city', query: 'Newark' }), assets, settings)
    expect(response.status).toBe(503)
    expect(fetch).not.toHaveBeenCalled()
  })
  it('preserves shared quota Retry-After without an outbound request', async () => {
    vi.stubGlobal('fetch', vi.fn())
    const limited = vi.fn().mockResolvedValue({ ok: false, status: 429, code: 'RATE_LIMITED', message: 'Daily allowance reached.', retryAfterSeconds: 3600 })
    const response = await handleRequest(post('search', { type: 'city', query: 'Newark' }), assets,
      { ...env(), GEOAPIFY_BUDGET: { getByName: () => ({ search: limited, reverse: limited }) } })
    expect(response.status).toBe(429)
    expect(response.headers.get('Retry-After')).toBe('3600')
    expect(fetch).not.toHaveBeenCalled()
  })
  it.each<Record<string, string>>([{ Origin: 'https://other.test' }, { 'Sec-Fetch-Site': 'cross-site' }])('rejects cross-origin browser requests', async headers => {
    const response = await handleRequest(post('search', { type: 'city', query: 'Newark' }, headers), assets, env())
    expect(response.status).toBe(403)
  })
  it('rejects query strings, wrong media, oversized streaming bodies, malformed JSON, and wrong methods', async () => {
    const query = await handleRequest(post('search?q=Newark', {}), assets, env())
    const media = await handleRequest(post('search', {}, { 'Content-Type': 'text/plain' }), assets, env())
    const big = await handleRequest(post('search', { query: 'x'.repeat(9000) }), assets, env())
    const bad = await handleRequest(new Request('https://example.test/api/locations/search', { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: '{' }), assets, env())
    const method = await handleRequest(new Request('https://example.test/api/locations/search'), assets, env())
    expect([query.status, media.status, big.status, bad.status, method.status]).toEqual([400, 415, 413, 400, 405])
    expect(method.headers.get('Allow')).toBe('POST')
  })
  it('sanitizes upstream exceptions and does not log provider URLs or bodies', async () => {
    const log = vi.spyOn(console, 'log'); const errorLog = vi.spyOn(console, 'error')
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error(`https://api.geoapify.com/?apiKey=${testApiKey}&lat=40.74`)))
    const response = await handleRequest(post('search', { type: 'city', query: 'Newark' }), assets, env())
    const body = await response.text()
    expect(response.status).toBe(502)
    expect(body).not.toContain(testApiKey); expect(body).not.toContain('40.74')
    expect(log).not.toHaveBeenCalled(); expect(errorLog).not.toHaveBeenCalled()
  })
})

