import { describe, expect, it, vi } from 'vitest'
import { loadAttractionDetails } from '../../worker/providers/attraction-details'
import { VenuePhotos } from '../../worker/providers/venue-photos'
import { AttractionPhotos } from '../../worker/providers/attraction-photos'
import { loadAttractionCategory } from '../../worker/providers/attraction-places'
import { attractionExplanation, attractionSetting } from '../../shared/recommendations'
import { sourceWikipedia, type Attraction } from '../../shared/contracts/attractions'
import { attractionFeature, attractionFixture } from './attractions-fixtures'
import { testApiKey, testOrigin } from './location-fixtures'
import { ApiFault } from '../../worker/http'

const place = attractionFixture(), origin = testOrigin.place.coordinates
const photo = { url: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Fixture.jpg', pageUrl: 'https://commons.wikimedia.org/wiki/File:Fixture.jpg',
  author: 'Fixture Author', license: 'CC BY-SA 4.0' as const, licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/' }
describe('venue photo details and identity', () => {
  it('fetches exact details and accepts canonical IDs only for the same named nearby venue', async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ features: [attractionFeature({ place_id: 'canonical-id', wiki_and_media: { wikipedia: 'en:Fixture Museum' } })] }))
    const result = await loadAttractionDetails(testApiKey, place, 5000, fetcher)
    expect(result).toMatchObject({ id: place.id, wikipedia: 'Fixture Museum' })
    const url = new URL(fetcher.mock.calls[0][0]); expect(url.pathname).toBe('/v2/place-details')
    expect(Object.fromEntries(url.searchParams)).toEqual({ apiKey: testApiKey, id: place.id, features: 'details', lang: 'en' })
    expect(fetcher.mock.calls[0][1].redirect).toBe('manual')
  })
  it.each([{ name: 'Unrelated Museum' }, { lat: 41 }, { country_code: 'ca' }, { state_code: 'NY' }, { lat: 100 },
    { wiki_and_media: { wikidata: 'Q2' } }])('rejects wrong venue or entity metadata: %j', async overrides => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ features: [attractionFeature(overrides)] }))
    await expect(loadAttractionDetails(testApiKey, { ...place, wikidata: 'Q1' }, 5000, fetcher)).rejects.toMatchObject({ status: 502 })
  })
  it('rejects redirects, oversized bodies and throttling without retries', async () => {
    for (const response of [new Response(null, { status: 302 }), new Response('x'.repeat(300000), { headers: { 'Content-Type': 'application/json' } })]) {
      const fetcher = vi.fn().mockResolvedValue(response)
      await expect(loadAttractionDetails(testApiKey, place, 5000, fetcher)).rejects.toBeInstanceOf(ApiFault); expect(fetcher).toHaveBeenCalledTimes(1)
    }
    await expect(loadAttractionDetails(testApiKey, place, 5000, vi.fn().mockResolvedValue(new Response(null, { status: 429, headers: { 'Retry-After': '60' } })))).rejects.toMatchObject({ status: 429, retryAfterSeconds: 60 })
  })
  it('requires a discovered venue and current nearby origin, coalesces calls, caches public photos and does not cache provider errors', async () => {
    let now = 1000
    const details = vi.fn(async (value: Attraction) => ({ ...value, wikidata: 'Q1' }))
    const media = { enrich: vi.fn(async (values: Attraction[]) => values.map(value => ({ ...value, photo }))) }
    const service = new VenuePhotos(details, media, () => now)
    expect(await service.lookup(origin, place.id)).toMatchObject({ ok: false, status: 400 }); expect(details).not.toHaveBeenCalled()
    service.register([place])
    service.register([attractionFixture('paused-spa', { categories: ['spas'], sourceCategories: ['service.beauty.spa'] }),
      attractionFixture('paused-nails', { categories: ['nails'], sourceCategories: ['service.beauty'] })])
    expect(await service.lookup(origin, 'paused-spa')).toMatchObject({ ok: false, status: 400 })
    expect(await service.lookup(origin, 'paused-nails')).toMatchObject({ ok: false, status: 400 })
    expect(details).not.toHaveBeenCalled()
    expect(await service.lookup({ lat: 1, lon: 1 }, place.id)).toMatchObject({ ok: false, status: 400 })
    const results = await Promise.all([service.lookup(origin, place.id), service.lookup(origin, place.id)])
    expect(results).toEqual([{ ok: true, result: { placeId: place.id, photo } }, { ok: true, result: { placeId: place.id, photo } }])
    await service.lookup(origin, place.id); expect(details).toHaveBeenCalledTimes(1); expect(media.enrich).toHaveBeenCalledTimes(1)
    now += 3600001; expect(await service.lookup(origin, place.id)).toMatchObject({ ok: false, status: 400 })
    service.register([place]); expect(await service.lookup(origin, place.id)).toMatchObject({ ok: true }); expect(details).toHaveBeenCalledTimes(1)
    service.register([{ ...place, name: 'Changed identity' }]); await service.lookup(origin, place.id); expect(details).toHaveBeenCalledTimes(2)
    const failed = new VenuePhotos(vi.fn().mockRejectedValue(new ApiFault(429, 'RATE_LIMITED', 'Wait.', 60)), media)
    failed.register([place]); expect(await failed.lookup(origin, place.id)).toMatchObject({ ok: false, status: 429, retryAfterSeconds: 60 })
  })
  it('retains verified details across a media outage and prevents charged detail work during media cooldown', async () => {
    let now = 1000
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '60' } }))
      .mockResolvedValueOnce(Response.json({ query: { pages: [] } }))
      .mockResolvedValueOnce(Response.json({ query: { pages: [] } }))
    const details = vi.fn(async (value: Attraction) => ({ ...value, commonsFile: 'File:Fixture.jpg' }))
    const service = new VenuePhotos(details, new AttractionPhotos(fetcher, () => now), () => now)
    service.register([place, { ...place, id: 'second-venue' }])
    expect(await service.lookup(origin, place.id)).toMatchObject({ ok: true, result: { photo: null, diagnostic: { status: 'metadata_unavailable', upstreamStatus: 429 } } })
    expect(await service.lookup(origin, 'second-venue')).toMatchObject({ ok: false, status: 429, retryAfterSeconds: 60 })
    expect(details).toHaveBeenCalledTimes(1)
    now += 61000
    expect(await service.lookup(origin, place.id)).toMatchObject({ ok: true, result: { photo: null, diagnostic: { status: 'no_image' } } })
    expect(details).toHaveBeenCalledTimes(1); expect(fetcher).toHaveBeenCalledTimes(3)
    await service.lookup(origin, place.id); expect(fetcher).toHaveBeenCalledTimes(3)
  })
  it('does not spend a Geoapify details request when the discovered venue already has an exact media reference', async () => {
    const details = vi.fn(async (value: Attraction) => value), media = { enrich: vi.fn(async (values: Attraction[]) => values.map(value => ({ ...value, photo }))) }
    const service = new VenuePhotos(details, media)
    service.register([{ ...place, wikidata: 'Q1' }])
    expect(await service.lookup(origin, place.id)).toMatchObject({ ok: true, result: { photo } })
    expect(details).not.toHaveBeenCalled()
    expect(media.enrich.mock.calls[0][0][0].wikidata).toBe('Q1')
  })
  it('resolves a source-linked Wikipedia redirect to Wikidata then a credited Commons photo', async () => {
    const fetcher = vi.fn(async input => {
      const url = new URL(input)
      if (url.hostname === 'en.wikipedia.org') return Response.json({ query: { normalized: [{ from: 'Fixture_Museum', to: 'Fixture Museum' }],
        redirects: [{ from: 'Fixture Museum', to: 'Canonical Museum' }], pages: [{ title: 'Canonical Museum', pageprops: { wikibase_item: 'Q1' } }] } })
      if (url.hostname === 'www.wikidata.org') return Response.json({ entities: { Q1: { claims: { P18: [{ mainsnak: { datavalue: { value: 'Fixture.jpg', type: 'string' } } }] } } } })
      return Response.json({ query: { pages: [{ title: 'File:Fixture.jpg', imageinfo: [{ thumburl: photo.url, descriptionurl: photo.pageUrl, mime: 'image/jpeg',
        extmetadata: { Artist: { value: photo.author }, LicenseShortName: { value: photo.license }, LicenseUrl: { value: photo.licenseUrl } } }] }] } })
    })
    const media = new AttractionPhotos(fetcher)
    expect((await media.enrich([{ ...place, wikipedia: 'Fixture Museum' }]))[0].photo).toEqual(photo)
    await media.enrich([{ ...place, wikipedia: 'Fixture Museum' }]); expect(fetcher).toHaveBeenCalledTimes(3)
    expect(sourceWikipedia('https://en.wikipedia.org/wiki/Fixture_Museum')).toBe('Fixture Museum')
    expect(sourceWikipedia('https://evil.example/wiki/Fixture_Museum')).toBeUndefined()
    expect(sourceWikipedia('en:Page|Other')).toBeUndefined()
  })
})
describe('dining and self-care categories', () => {
  it.each([['restaurants', 'catering.restaurant', 'Fixture Bistro'], ['spas', 'service.beauty.spa', 'Fixture Spa'], ['nails', 'service.beauty', 'Fixture Nails']] as const)('loads %s with fixed categories and explains its potential indoor role', async (category, code, name) => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ type: 'FeatureCollection', features: [attractionFeature({ categories: [code], name })] }))
    const result = await loadAttractionCategory(testApiKey, origin, category, 5000, fetcher)
    expect(result.places[0].categories).toContain(category); expect(attractionSetting(result.places[0])).toBe('indoor')
    const url = new URL(fetcher.mock.calls[0][0]); expect(url.searchParams.get('categories')).toContain(code)
    expect(url.searchParams.get('name')).toBe(category === 'nails' ? 'nail' : null)
    expect(attractionExplanation(result.places[0], { status: 'unavailable', reason: 'missing' }, 'imperial')).toContain('unavailable')
  })
  it('does not treat a general hair salon as a manicure/pedicure venue or an outdoor bath as confirmed indoors', async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ type: 'FeatureCollection', features: [attractionFeature({ name: 'Fixture Hairdresser', categories: ['service.beauty.hairdresser'] })] }))
    expect((await loadAttractionCategory(testApiKey, origin, 'nails', 5000, fetcher)).places).toEqual([])
    expect(attractionSetting(attractionFixture('bath', { name: 'Fixture Bath', categories: ['spas'], sourceCategories: ['leisure.spa.public_bath'] }))).toBe('unknown')
  })
})
