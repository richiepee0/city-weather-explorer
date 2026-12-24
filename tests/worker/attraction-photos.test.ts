import { describe, expect, it, vi } from 'vitest'
import { AttractionPhotos } from '../../worker/providers/attraction-photos'
import { attractionPhotoSchema, sourceCommonsFile } from '../../shared/contracts/attractions'
import { attractionFixture } from './attractions-fixtures'

const photo = { url: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Fixture.jpg/640px-Fixture.jpg',
  pageUrl: 'https://commons.wikimedia.org/wiki/File:Fixture.jpg', author: 'Fixture Author & Co', license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/' }
function fileResponse(overrides = {}) {
  return { query: { pages: [{ title: 'File:Fixture.jpg', imageinfo: [{ thumburl: photo.url, descriptionurl: photo.pageUrl, mime: 'image/jpeg',
    extmetadata: { Artist: { value: '<a href="https://example.org">Fixture Author &amp; Co</a>' }, LicenseShortName: { value: photo.license }, LicenseUrl: { value: photo.licenseUrl } }, ...overrides }] }] } }
}
describe('bounded exact-venue photo enrichment', () => {
  it('accepts the same recognized licence URL with or without its conventional trailing slash', async () => {
    const data = fileResponse(); data.query.pages[0].imageinfo[0].extmetadata.LicenseUrl.value = 'http://creativecommons.org/licenses/by-sa/4.0'
    const fetcher = vi.fn<typeof fetch>(async () => Response.json(data))
    expect((await new AttractionPhotos(fetcher).enrich([attractionFixture('a', { commonsFile: 'File:Fixture.jpg' })]))[0].photo).toEqual(photo)
  })
  it('accepts current Wikimedia thumbnail URLs and follows bounded Commons file redirects', async () => {
    const current = { ...photo, url: photo.url.replace('upload.wikimedia.org', 'thumb.wikimedia.org') }
    const data = { query: { normalized: [{ from: 'File:Old_photo.jpg', to: 'File:Old photo.jpg' }],
      redirects: [{ from: 'File:Old photo.jpg', to: 'File:Fixture.jpg' }], pages: fileResponse({ thumburl: current.url }).query.pages } }
    const fetcher = vi.fn<typeof fetch>(async () => Response.json(data))
    const result = await new AttractionPhotos(fetcher).enrich([attractionFixture('a', { commonsFile: 'File:Old_photo.jpg' })])
    expect(result[0].photo).toEqual(current)
    expect(sourceCommonsFile(current.url)).toBe('File:Fixture.jpg')
    expect(new URL(String(fetcher.mock.calls[0][0])).searchParams.get('redirects')).toBe('1')
    for (const url of ['https://thumb.wikimedia.org.evil.example/wikipedia/commons/thumb/a/a.jpg',
      'https://thumb.wikimedia.org/wikipedia/en/thumb/a/a.jpg', 'https://thumb.wikimedia.org/wikipedia/commons/a/a.jpg',
      'https://user@thumb.wikimedia.org/wikipedia/commons/thumb/a/a.jpg', current.url + '?tracking=1']) {
      expect(attractionPhotoSchema.safeParse({ ...current, url }).success).toBe(false)
      expect(sourceCommonsFile(url)).toBeUndefined()
    }
  })
  it('distinguishes source absence, rejected rights and transient provider failure without caching an outage', async () => {
    const report = vi.fn(), place = attractionFixture('a', { commonsFile: 'File:Fixture.jpg' })
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null, { status: 403 })).mockResolvedValueOnce(Response.json(fileResponse()))
    const service = new AttractionPhotos(fetcher)
    await service.enrich([attractionFixture()], undefined, report)
    expect(report).toHaveBeenLastCalledWith({ status: 'no_reference' }); expect(fetcher).not.toHaveBeenCalled()
    await service.enrich([place], undefined, report)
    expect(report).toHaveBeenLastCalledWith({ status: 'metadata_unavailable', reason: 'http', stage: 'commons', upstreamStatus: 403 })
    expect((await service.enrich([place], undefined, report))[0].photo).toEqual(photo)
    expect(report).toHaveBeenLastCalledWith({ status: 'available' })
    const rejected = new AttractionPhotos(vi.fn(async () => Response.json(fileResponse({ mime: 'image/svg+xml' }))))
    await rejected.enrich([place], undefined, report)
    expect(report).toHaveBeenLastCalledWith({ status: 'metadata_rejected', stage: 'commons' })
  })
  it('allows a bounded cold card lookup longer than the opportunistic batch timeout', async () => {
    const fetcher = vi.fn<typeof fetch>((_input, init) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => resolve(Response.json(fileResponse())), 2000)
      init?.signal?.addEventListener('abort', () => { clearTimeout(timer); reject(new DOMException('Aborted', 'AbortError')) }, { once: true })
    }))
    const service = new AttractionPhotos(fetcher), report = vi.fn()
    const result = await service.enrich([attractionFixture('a', { commonsFile: 'File:Fixture.jpg' })], Date.now() + 8000, report, 'card')
    expect(result[0].photo).toEqual(photo); expect(report).toHaveBeenCalledWith({ status: 'available' })
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it('reports a network failure without exposing upstream exception text', async () => {
    const report = vi.fn(), fetcher = vi.fn<typeof fetch>(async () => { throw new Error('secret upstream details') })
    await new AttractionPhotos(fetcher).enrich([attractionFixture('a', { wikidata: 'Q1' })], undefined, report)
    expect(report).toHaveBeenCalledWith({ status: 'metadata_unavailable', stage: 'wikidata', reason: 'network' })
    expect(JSON.stringify(report.mock.calls)).not.toContain('secret')
  })
  it('accepts an explicitly declared public-domain dedication without inventing missing rights', async () => {
    const metadata = { Artist: { value: 'Fixture Author &amp; Co' }, LicenseShortName: { value: 'Public domain' },
      Copyrighted: { value: 'False' }, UsageTerms: { value: 'Public domain' } }
    const place = attractionFixture('pd', { commonsFile: 'File:Fixture.jpg' })
    const service = new AttractionPhotos(vi.fn(async () => Response.json(fileResponse({ extmetadata: metadata }))))
    expect((await service.enrich([place]))[0].photo).toEqual({ ...photo, license: 'Public domain', licenseUrl: 'https://creativecommons.org/publicdomain/mark/1.0/' })
    for (const changes of [{ Copyrighted: { value: 'True' } }, { UsageTerms: { value: 'Permission required' } }, { Copyrighted: undefined },
      { LicenseUrl: { value: 'https://example.org/rights' } }]) {
      const rejected = new AttractionPhotos(vi.fn(async () => Response.json(fileResponse({ extmetadata: { ...metadata, ...changes } }))))
      expect((await rejected.enrich([place]))[0].photo).toBeUndefined()
    }
  })
  it('resolves an exact redirected article only when its public point and Commons thumbnail corroborate the venue', async () => {
    const place = attractionFixture('article'), current = { ...photo, url: photo.url.replace('upload.wikimedia.org', 'thumb.wikimedia.org') }
    const fetcher = vi.fn<typeof fetch>(async input => {
      const url = new URL(String(input))
      return url.hostname === 'en.wikipedia.org' ? Response.json({ query: { redirects: [{ from: place.name, to: 'Canonical Museum' }],
        pages: [{ title: 'Canonical Museum', pageimage: 'Fixture.jpg', thumbnail: { source: current.url }, coordinates: [{ ...place.coordinates, globe: 'earth' }] }] } })
        : Response.json(fileResponse({ thumburl: current.url }))
    })
    const service = new AttractionPhotos(fetcher), report = vi.fn()
    const result = await service.enrich([place], Date.now() + 8000, report, 'card')
    expect(result[0].photo).toEqual(current); expect(report).toHaveBeenLastCalledWith({ status: 'available' })
    const article = new URL(String(fetcher.mock.calls[0][0]))
    expect(article.searchParams.get('titles')).toBe(place.name); expect(article.searchParams.get('pilicense')).toBe('free')
    expect(article.href).not.toMatch(/40\.74|-74\.17|descriptor|apiKey/)
    await service.enrich([place], Date.now() + 8000, report, 'card'); expect(fetcher).toHaveBeenCalledTimes(2)
    await service.enrich([{ ...place, coordinates: { lat: 41, lon: -74 } }], Date.now() + 8000, report, 'card')
    expect(fetcher).toHaveBeenCalledTimes(3)
  })
  it.each(['distant', 'missing-point', 'local-image', 'different-file', 'unlinked-title'] as const)('rejects uncorroborated article imagery: %s', async kind => {
    const place = attractionFixture('article')
    const page = { title: kind === 'unlinked-title' ? 'Unrelated title' : place.name, pageimage: kind === 'different-file' ? 'Other.jpg' : 'Fixture.jpg',
      thumbnail: { source: kind === 'local-image' ? photo.url.replace('/commons/', '/en/') : photo.url },
      ...(kind === 'missing-point' ? {} : { coordinates: [{ ...(kind === 'distant' ? { lat: 41, lon: -74 } : place.coordinates), globe: 'earth' }] }) }
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({ query: { pages: [page] } }))
    expect((await new AttractionPhotos(fetcher).enrich([place], Date.now() + 8000, () => {}, 'card'))[0].photo).toBeUndefined()
    expect(fetcher).toHaveBeenCalledTimes(kind === 'different-file' ? 2 : 1)
  })
  it('accepts an article image alias only after Commons proves the canonical file identity', async () => {
    const place = attractionFixture('alias')
    const fetcher = vi.fn<typeof fetch>(async input => new URL(String(input)).hostname === 'en.wikipedia.org'
      ? Response.json({ query: { pages: [{ title: place.name, pageimage: 'Old name.jpg', thumbnail: { source: photo.url },
        coordinates: [{ ...place.coordinates, globe: 'earth' }] }] } })
      : Response.json({ query: { redirects: [{ from: 'File:Old name.jpg', to: 'File:Fixture.jpg' }], pages: fileResponse().query.pages } }))
    const result = await new AttractionPhotos(fetcher).enrich([place], Date.now() + 8000, () => {}, 'card')
    expect(result[0].photo).toEqual(photo); expect(fetcher).toHaveBeenCalledTimes(2)
  })
  it('keeps a transient fallback failure retryable even when the first image had unusable metadata', async () => {
    const report = vi.fn(), fetcher = vi.fn<typeof fetch>(async input => new URL(String(input)).hostname === 'commons.wikimedia.org'
      ? Response.json(fileResponse({ mime: 'image/svg+xml' })) : new Response(null, { status: 503 }))
    await new AttractionPhotos(fetcher).enrich([attractionFixture('fallback-failure', { commonsFile: 'File:Fixture.jpg' })], Date.now() + 8000, report, 'card')
    expect(report).toHaveBeenLastCalledWith({ status: 'metadata_unavailable', reason: 'http', stage: 'wikipedia', upstreamStatus: 503 })
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
  it('falls back after a referenced entity has no image, but never after an upstream throttle', async () => {
    const place = attractionFixture('linked', { wikidata: 'Q1' })
    const fetcher = vi.fn<typeof fetch>(async input => {
      const url = new URL(String(input))
      if (url.hostname === 'www.wikidata.org') return Response.json({ entities: { Q1: { claims: {} } } })
      if (url.hostname === 'en.wikipedia.org') return Response.json({ query: { pages: [{ title: place.name, pageimage: 'Fixture.jpg',
        thumbnail: { source: photo.url }, coordinates: [{ ...place.coordinates, globe: 'earth' }] }] } })
      return Response.json(fileResponse())
    })
    const result = await new AttractionPhotos(fetcher).enrich([place], Date.now() + 8000, () => {}, 'card')
    expect(result[0]).toMatchObject({ wikidata: 'Q1', commonsFile: 'File:Fixture.jpg', photo })
    expect(fetcher).toHaveBeenCalledTimes(3)
    const throttled = vi.fn<typeof fetch>(async () => new Response(null, { status: 429 }))
    await new AttractionPhotos(throttled).enrich([place], Date.now() + 8000, () => {}, 'card')
    expect(throttled).toHaveBeenCalledTimes(1)
  })
  it('keeps usable photos when another entity has a no-value image claim or malformed file metadata', async () => {
    const fetcher = vi.fn<typeof fetch>(async input => new URL(String(input)).hostname === 'www.wikidata.org'
      ? Response.json({ entities: { Q1: { claims: { P18: [{ mainsnak: { datavalue: { value: 'Fixture.jpg', type: 'string' } } }] } }, Q2: { claims: { P18: [{ mainsnak: { snaktype: 'novalue' } }] } } } })
      : Response.json({ query: { pages: [...fileResponse().query.pages, { title: 42, imageinfo: 'invalid' }] } }))
    const result = await new AttractionPhotos(fetcher).enrich([attractionFixture('a', { wikidata: 'Q1' }), attractionFixture('b', { wikidata: 'Q2' })])
    expect(result[0].photo).toEqual(photo); expect(result[1].photo).toBeUndefined()
  })
  it('resolves a source entity image, validates licence/credit, caches metadata and never sends viewer coordinates', async () => {
    const fetcher = vi.fn<typeof fetch>(async input => new URL(String(input)).hostname === 'www.wikidata.org'
      ? Response.json({ entities: { Q1: { claims: { P18: [{ rank: 'normal', mainsnak: { datavalue: { value: 'Fixture.jpg', type: 'string' } } }] } } } })
      : Response.json(fileResponse()))
    const service = new AttractionPhotos(fetcher), place = attractionFixture('a', { wikidata: 'Q1' })
    expect((await service.enrich([place]))[0].photo).toEqual(photo)
    expect((await service.enrich([place]))[0].photo).toEqual(photo); expect(fetcher).toHaveBeenCalledTimes(2)
    for (const [input, init] of fetcher.mock.calls) {
      const url = new URL(String(input)); expect(url.pathname).toBe('/w/api.php')
      expect(url.href).not.toMatch(/40\.74|-74\.17|descriptor|apiKey/); expect(init?.redirect).toBe('manual')
    }
    expect(place.photo).toBeUndefined()
  })
  it('uses an explicit Commons file without entity lookup and leaves unreferenced venues intact', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json(fileResponse())), service = new AttractionPhotos(fetcher)
    const result = await service.enrich([attractionFixture('a', { commonsFile: 'File:Fixture.jpg' }), attractionFixture('b')])
    expect(result[0].photo).toEqual(photo); expect(result[1].photo).toBeUndefined(); expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it.each([
    { thumburl: 'https://evil.example/image.jpg' }, { mime: 'image/svg+xml' },
    { extmetadata: { Artist: { value: 'Unknown' }, LicenseShortName: { value: 'All rights reserved' }, LicenseUrl: { value: 'https://example.org' } } },
    { extmetadata: { Artist: { value: 'Fixture' }, LicenseShortName: { value: photo.license }, LicenseUrl: { value: photo.licenseUrl }, Restrictions: { value: 'permission required' } } },
  ])('falls back on unusable or unlicensed imagery without losing venues: %j', async overrides => {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json(fileResponse(overrides))), place = attractionFixture('a', { commonsFile: 'File:Fixture.jpg' })
    expect(await new AttractionPhotos(fetcher).enrich([place])).toEqual([place])
  })
  it('honours photo-provider cooldown, does not retry and skips expired work or arbitrary source URLs', async () => {
    let now = 1000
    const fetcher = vi.fn<typeof fetch>(async () => new Response(null, { status: 429, headers: { 'Retry-After': '60' } }))
    const service = new AttractionPhotos(fetcher, () => now), place = attractionFixture('a', { commonsFile: 'File:Fixture.jpg' })
    expect(await service.enrich([place])).toEqual([place]); await service.enrich([place]); expect(fetcher).toHaveBeenCalledTimes(1)
    now += 61000; await service.enrich([place]); expect(fetcher).toHaveBeenCalledTimes(2)
    await service.enrich([place], now); expect(fetcher).toHaveBeenCalledTimes(2)
    expect(attractionPhotoSchema.safeParse({ ...photo, url: 'javascript:alert(1)' }).success).toBe(false)
  })
})
