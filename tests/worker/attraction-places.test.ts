import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadAttractionCategory } from '../../worker/providers/attraction-places'
import { safeWebsite } from '../../shared/contracts/attractions'
import { testApiKey, testOrigin } from './location-fixtures'
import { attractionFeature } from './attractions-fixtures'

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })
const collection = (features: unknown[]) => ({ type: 'FeatureCollection', features })
describe('named attraction Places adapter', () => {
  it('requests the zoo category and retains only the validated entity identity from source metadata', async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json(collection([attractionFeature({ categories: ['entertainment.zoo'],
      datasource: { raw: { wikidata: 'Q123', image: 'https://commons.wikimedia.org/wiki/File:Fixture.jpg' } } })])))
    const data = await loadAttractionCategory(testApiKey, testOrigin.place.coordinates, 'zoos', 5000, fetcher)
    expect(new URL(fetcher.mock.calls[0][0]).searchParams.get('categories')).toBe('entertainment.zoo')
    expect(data.places[0]).toMatchObject({ categories: ['zoos'], wikidata: 'Q123' })
    expect(data.places[0]).not.toHaveProperty('photo'); expect(data.places[0]).not.toHaveProperty('commonsFile')
  })
  it('uses a fixed named-result category query within fifteen miles, validates and keeps multi-category metadata', async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json(collection([
      attractionFeature({ categories: ['entertainment.museum', 'tourism.sights.building'], website: 'https://example.org/info' }),
      attractionFeature({ name: '   ' }), attractionFeature({ name: null }), attractionFeature({ country_code: 'ca' }), attractionFeature({ country_code: 'mx' }),
      attractionFeature({ state_code: 'PR' }), attractionFeature({ lat: 41.8 }), attractionFeature({ lat: 100 }), attractionFeature({ categories: ['catering.restaurant'] }),
    ])))
    vi.stubGlobal('fetch', fetcher)
    const data = await loadAttractionCategory(testApiKey, testOrigin.place.coordinates, 'museums', 5000)
    expect(data.places).toHaveLength(1); expect(data.partial).toBe(true)
    expect(data.places[0]).toMatchObject({ name: 'Fixture Museum', categories: ['museums', 'landmarks'], address: 'Synthetic address, Newark, NJ', website: 'https://example.org/info' })
    const url = new URL(fetcher.mock.calls[0][0])
    expect(url.origin + url.pathname).toBe('https://api.geoapify.com/v2/places')
    expect(url.searchParams.get('categories')).toBe('entertainment.museum')
    expect(url.searchParams.get('conditions')).toBe('named'); expect(url.searchParams.get('limit')).toBe('20')
    expect(url.searchParams.get('filter')).toBe('circle:-74.1724,40.7357,24140.16')
    expect(fetcher.mock.calls[0][1].redirect).toBe('manual')
  })
  it('keeps usable records with missing optional details and excludes unusable optional website links', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(collection([attractionFeature({ formatted: null, website: 'javascript:alert(1)' })]))))
    const data = await loadAttractionCategory(testApiKey, testOrigin.place.coordinates, 'museums', 5000)
    expect(data.places[0]).toMatchObject({ address: null, website: null })
    expect(data.places[0]).not.toHaveProperty('hours'); expect(data.places[0]).not.toHaveProperty('rating')
    expect(data.places[0]).not.toHaveProperty('indoor'); expect(data.places[0]).not.toHaveProperty('price')
  })
  it('identifies bounded result coverage and rejects an oversized collection/body or non-JSON response', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(collection(Array.from({ length: 20 }, () => attractionFeature())))))
    expect((await loadAttractionCategory(testApiKey, testOrigin.place.coordinates, 'museums', 5000)).limited).toBe(true)
    for (const response of [Response.json(collection(Array.from({ length: 21 }, () => attractionFeature()))), new Response('x'.repeat(524289), { headers: { 'Content-Type': 'application/json' } }), new Response('<html>provider</html>')]) {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response))
      await expect(loadAttractionCategory(testApiKey, testOrigin.place.coordinates, 'museums', 5000)).rejects.toMatchObject({ status: 502 })
    }
  })
  it.each([302, 500, 429])('handles provider HTTP %i without exposing its body or following redirects', async status => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('private-provider-body', { status, headers: { 'Retry-After': '90' } })))
    await expect(loadAttractionCategory(testApiKey, testOrigin.place.coordinates, 'museums', 5000)).rejects.toMatchObject({ status: status === 429 ? 429 : 502, ...(status === 429 ? { retryAfterSeconds: 90 } : {}) })
  })
  it('aborts a stalled fetch within its supplied remaining deadline', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', vi.fn().mockImplementation((_url, init) => new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted'))))))
    const work = expect(loadAttractionCategory(testApiKey, testOrigin.place.coordinates, 'museums', 200)).rejects.toMatchObject({ status: 504 })
    await vi.advanceTimersByTimeAsync(201); await work
  })
  it.each(['javascript:alert(1)', 'data:text/html,fixture', 'http://example.org', 'https://fixture:fixture@example.org', 'https://127.0.0.1', 'https://[::1]', 'https://localhost', 'not-a-url'])('rejects an unusable website URL: %s', value => {
    expect(safeWebsite(value)).toBeNull()
  })
})
