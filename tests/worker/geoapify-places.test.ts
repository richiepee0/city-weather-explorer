import { afterEach, describe, expect, it, vi } from 'vitest'
import { discoverCandidates } from '../../worker/providers/geoapify-places'
import { testApiKey, testOrigin } from './location-fixtures'

const feature = (properties: Record<string, unknown> = {}) => ({ properties: { place_id: 'point-harrison', country_code: 'us', state_code: 'NJ', lat: 40.75, lon: -74.15, categories: ['populated_place.town'], ...properties } })
const collection = (features: unknown[]) => ({ type: 'FeatureCollection', features })
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })
describe('bounded Places adapter', () => {
  it('uses fixed HTTPS path, 20-result pages, radius and proximity; validates countries/states/categories', async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json(collection([feature(), feature({ country_code: 'ca' }), feature({ country_code: 'mx' }), feature({ state_code: 'PR' }), feature({ categories: ['populated_place.neighbourhood'] }), feature({ lat: 100 }), {}])))
    vi.stubGlobal('fetch', fetcher)
    const result = await discoverCandidates(testApiKey, testOrigin.place.coordinates, 20, 5000)
    expect(result.candidates).toHaveLength(1); expect(result.partial).toBe(true)
    const url = new URL(fetcher.mock.calls[0][0])
    expect(url.origin + url.pathname).toBe('https://api.geoapify.com/v2/places')
    expect(url.searchParams.get('limit')).toBe('20'); expect(url.searchParams.get('offset')).toBe('20')
    expect(url.searchParams.get('filter')).toBe('circle:-74.1724,40.7357,48280.32')
    expect(fetcher.mock.calls[0][1].redirect).toBe('manual')
  })
  it.each([302, 500, 429])('sanitizes provider HTTP %i and preserves bounded cooldowns', async status => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('private-provider-data', { status, headers: { 'Retry-After': '90' } })))
    const work = discoverCandidates(testApiKey, testOrigin.place.coordinates, 0, 5000)
    await expect(work).rejects.toMatchObject({ status: status === 429 ? 429 : 502, ...(status === 429 ? { retryAfterSeconds: 90 } : {}) })
  })
  it('rejects oversized, non-JSON and malformed collections', async () => {
    for (const response of [new Response('x'.repeat(524289), { headers: { 'Content-Type': 'application/json' } }), new Response('<html>private</html>'), Response.json(collection(Array.from({ length: 21 }, () => feature())))]) {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response))
      await expect(discoverCandidates(testApiKey, testOrigin.place.coordinates, 0, 5000)).rejects.toMatchObject({ status: 502 })
    }
  })
  it('aborts a stalled fetch within its remaining route deadline', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', vi.fn().mockImplementation((_url, init) => new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted'))))))
    const work = expect(discoverCandidates(testApiKey, testOrigin.place.coordinates, 0, 200)).rejects.toMatchObject({ status: 504 })
    await vi.advanceTimersByTimeAsync(201); await work
  })
})
