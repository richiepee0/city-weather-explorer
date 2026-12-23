import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadAttractions } from '../../src/features/attractions/api'
import { attractionLinks } from '../../src/features/attractions/links'
import { attractionsFixture, attractionFixture } from './attractions-fixtures'
import { resolvedFixture } from './weather-fixtures'

afterEach(() => vi.unstubAllGlobals())
describe('attraction client and destination links', () => {
  it('reconciles legacy duplicate venue records before category counts or rendering', async () => {
    const data = attractionsFixture(); data.places = [attractionFixture('node'), attractionFixture('boundary', { name: 'THE FIXTURE MUSEUM', categories: ['landmarks'], sourceCategories: ['tourism.attraction'] })]
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(data)))
    const result = await loadAttractions(resolvedFixture(), new AbortController().signal)
    expect(result.attractions.places).toHaveLength(1)
    expect(result.attractions.places[0].categories).toEqual(['museums', 'landmarks'])
  })
  it('renews an expired origin once and then uses the refreshed descriptor', async () => {
    const next = { ...resolvedFixture(), descriptor: 'renewed-origin' }
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ error: { code: 'LOCATION_EXPIRED', message: 'Expired.' } }, { status: 410 }))
      .mockResolvedValueOnce(Response.json(next)).mockResolvedValueOnce(Response.json(attractionsFixture()))
    vi.stubGlobal('fetch', fetcher)
    expect((await loadAttractions(resolvedFixture(), new AbortController().signal)).selection.descriptor).toBe('renewed-origin')
    expect(fetcher.mock.calls.map(call => call[0])).toEqual(['/api/attractions', '/api/locations/resolve', '/api/attractions'])
    expect(JSON.parse(fetcher.mock.calls[2][1].body)).toEqual({ descriptor: 'renewed-origin' })
  })
  it('stops on repeated expiry or a changed renewal origin without a retry loop', async () => {
    const expired = () => Response.json({ error: { code: 'LOCATION_EXPIRED', message: 'Expired.' } }, { status: 410 })
    const fetcher = vi.fn().mockResolvedValueOnce(expired()).mockResolvedValueOnce(Response.json(resolvedFixture())).mockResolvedValueOnce(expired())
    vi.stubGlobal('fetch', fetcher)
    await expect(loadAttractions(resolvedFixture(), new AbortController().signal)).rejects.toMatchObject({ code: 'LOCATION_EXPIRED' })
    expect(fetcher).toHaveBeenCalledTimes(3)
    const changed = resolvedFixture(); changed.location.place.coordinates = { lat: 35, lon: -118 }
    fetcher.mockReset().mockResolvedValueOnce(expired()).mockResolvedValueOnce(Response.json(changed))
    await expect(loadAttractions(resolvedFixture(), new AbortController().signal)).rejects.toMatchObject({ code: 'LOCATION_RENEWAL_FAILED' })
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
  it('rejects malformed success data and preserves bounded cooldown errors', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ places: ['invalid'] })))
    await expect(loadAttractions(resolvedFixture(), new AbortController().signal)).rejects.toMatchObject({ code: 'PROVIDER_INVALID_RESPONSE' })
    const now = Date.now()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ error: { code: 'RATE_LIMITED', message: 'Wait.', retryAfterSeconds: 60 } }, { status: 429 })))
    const limited = await loadAttractions(resolvedFixture(), new AbortController().signal).catch(error => error)
    expect(limited).toMatchObject({ code: 'RATE_LIMITED' })
    expect(limited.retryAt).toBeGreaterThanOrEqual(now + 60000)
    expect(limited.retryAt).toBeLessThanOrEqual(Date.now() + 60000)
  })
  it('constructs Maps links with only the public destination, without origin or provider IDs', () => {
    const place = attractionFixture(), links = attractionLinks(place)
    const map = new URL(links.map), directions = new URL(links.directions)
    expect(map.origin + map.pathname).toBe('https://www.google.com/maps/search/')
    expect(map.searchParams.get('api')).toBe('1'); expect(map.searchParams.get('query')).toBe('40.74,-74.17')
    expect(directions.searchParams.get('destination')).toBe('40.74,-74.17')
    expect(directions.searchParams.has('origin')).toBe(false)
    expect(links.map + links.directions).not.toContain(place.id)
  })
})
