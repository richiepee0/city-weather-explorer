import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Miniflare, Response, convertV4MiniflareOptions } from 'miniflare'
import { providerPlace, testApiKey, testSecret } from '../worker/location-fixtures.ts'

test('attractions and nearby discovery run together through the existing shared RPC budget', async t => {
  const calls = [], starts = []
  let failParks = false, throttle = false, includePhoto = false, detailsOnly = false, articleOnly = false, articleQueries = 0
  const mediaCalls = []
  const application = readFileSync('.cloudflare/output/v1/workers/default/bundle/index.js', 'utf8')
  const persistence = mkdtempSync(join(tmpdir(), 'attractions-budget-'))
  const bindings = { UPSTREAM_LOOKUPS_ENABLED: 'true', NEARBY_LOOKUPS_ENABLED: 'true', ATTRACTIONS_LOOKUPS_ENABLED: 'true', GEOAPIFY_API_KEY: testApiKey, LOCATION_SIGNING_SECRET: testSecret }
  const feature = (id, name, categories) => ({ properties: { place_id: id, name, country_code: 'us', state_code: 'NJ',
    lat: 40.74, lon: -74.17, categories, ...(includePhoto && categories.includes('entertainment.museum') ? { datasource: { raw: { wikidata: 'Q1' } } } : {}) } })
  const outboundService = request => {
    const url = new URL(request.url)
    if (url.hostname === 'en.wikipedia.org') {
      mediaCalls.push(url.hostname); assert.equal(url.searchParams.get('titles'), 'Fixture Museum')
      if (url.searchParams.get('prop') === 'coordinates|pageimages') {
        articleQueries++; assert.equal(url.searchParams.get('pilicense'), 'free')
        return Response.json({ query: { pages: [{ title: 'Fixture Museum', pageimage: 'ArticleFixture.jpg',
          thumbnail: { source: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/a/ab/ArticleFixture.jpg/640px-ArticleFixture.jpg' },
          coordinates: [{ lat: 40.74, lon: -74.17, globe: 'earth' }] }] } })
      }
      return Response.json({ query: { pages: [{ title: 'Fixture Museum', pageprops: { wikibase_item: 'Q1' } }] } })
    }
    if (url.hostname === 'www.wikidata.org') {
      mediaCalls.push(url.hostname); assert.equal(url.searchParams.get('ids'), 'Q1')
      return Response.json({ entities: { Q1: { claims: { P18: [{ mainsnak: { datavalue: { value: 'Fixture.jpg', type: 'string' } } }] } } } })
    }
    if (url.hostname === 'commons.wikimedia.org') {
      mediaCalls.push(url.hostname); const title = url.searchParams.get('titles')
      assert.ok(['File:Fixture.jpg', 'File:ArticleFixture.jpg'].includes(title)); const filename = title.slice(5)
      return Response.json({ query: { pages: [{ title, imageinfo: [{ thumburl: `https://thumb.wikimedia.org/wikipedia/commons/thumb/a/ab/${filename}/640px-${filename}`,
        descriptionurl: `https://commons.wikimedia.org/wiki/${title}`, mime: 'image/jpeg', extmetadata: { Artist: { value: '<b>Fixture Author</b>' }, LicenseShortName: { value: 'CC BY-SA 4.0' },
          LicenseUrl: { value: 'https://creativecommons.org/licenses/by-sa/4.0' } } }] }] } })
    }
    assert.equal(url.origin, 'https://api.geoapify.com'); assert.equal(url.searchParams.get('apiKey'), testApiKey)
    const category = url.searchParams.get('categories') ?? url.pathname
    calls.push(category)
    const dispatchedAt = Number(request.headers.get('X-Test-Dispatched-At'))
    assert.ok(Number.isFinite(dispatchedAt) && dispatchedAt > 0)
    starts.push(dispatchedAt)
    if (url.pathname === '/v2/place-details') {
      assert.equal(url.searchParams.get('id'), articleOnly ? 'article-museum' : 'details-museum'); assert.equal(url.searchParams.get('features'), 'details')
      const item = feature(articleOnly ? 'article-museum' : 'details-museum', 'Fixture Museum', ['entertainment.museum'])
      if (!articleOnly) item.properties.wiki_and_media = { wikipedia: 'en:Fixture Museum' }
      return Response.json({ features: [item] })
    }
    if (url.pathname === '/v2/places') {
      assert.equal(url.searchParams.get('limit'), '20'); assert.equal(url.searchParams.get('offset'), '0')
      if (category.startsWith('populated_place.')) return Response.json({ type: 'FeatureCollection', features: [feature('point-harrison', 'Harrison', ['populated_place.town'])] })
      assert.equal(url.searchParams.get('conditions'), 'named')
      assert.equal(url.searchParams.get('filter'), 'circle:-74.1724,40.7357,24140.16')
      if (throttle) return new Response(null, { status: 429, headers: { 'Retry-After': '60' } })
      if (category === 'leisure.park' && failParks) return new Response(null, { status: 502 })
      if (category === 'entertainment.zoo') return Response.json({ type: 'FeatureCollection', features: [] })
      return Response.json({ type: 'FeatureCollection', features: category === 'entertainment.museum'
        ? [feature(articleOnly ? 'article-museum' : detailsOnly ? 'details-museum' : 'fixture-museum', 'Fixture Museum', ['entertainment.museum'])]
        : [feature('fixture-memorial', 'Fixture Memorial', ['leisure.park', 'tourism.sights.memorial'])] })
    }
    assert.ok(['/v1/geocode/search', '/v1/geocode/reverse'].includes(url.pathname))
    const isCandidate = url.pathname === '/v1/geocode/reverse' && url.searchParams.get('lat') === '40.74'
    return Response.json({ results: [providerPlace(isCandidate ? { place_id: 'boundary-harrison', city: 'Harrison', lat: 40.746, lon: -74.156 } : { place_id: 'boundary-newark' })] })
  }
  const options = convertV4MiniflareOptions({ resourcePersistencePath: persistence, workers: [{ name: 'web', compatibilityDate: '2026-12-18', cf: false, bindings,
    modules: [{ type: 'ESModule', path: 'fixture-entry.mjs', contents: `import application from './application.mjs';
      export default { fetch(request, env, ctx) { return application.fetch(request, { ...env, LOCATION_RATE_LIMITER: { async limit() { return { success: true } } } }, ctx) } };` },
      { type: 'ESModule', path: 'application.mjs', contents: application }],
    durableObjects: { GEOAPIFY_BUDGET: { className: 'GeoapifyBudget', scriptName: 'budget-host', useSQLite: true } },
    serviceBindings: { ASSETS: () => new Response('No assets', { status: 404 }) }, outboundService,
  }, { name: 'budget-host', compatibilityDate: '2026-12-18', cf: false, bindings,
    modules: [{ type: 'ESModule', path: 'budget-host.mjs', contents: `
      import { GeoapifyBudget } from './budget-application.mjs';
      // Test-only instrumentation at the actual Worker dispatch boundary. Host
      // callback receipt times include variable RPC/event-loop scheduling delay.
      // Preserve workerd's native receiver checks. Binding/wrapping this in an
      // arrow would hide an illegal invocation in application API clients.
      const nativeFetch = globalThis.fetch;
      globalThis.fetch = function(input, init) {
        const request = new Request(input, init);
        request.headers.set('X-Test-Dispatched-At', String(Date.now()));
        return nativeFetch.call(this, request);
      };
      export { GeoapifyBudget };
    ` }, { type: 'ESModule', path: 'budget-application.mjs', contents: application }],
    durableObjects: { GEOAPIFY_BUDGET: { className: 'GeoapifyBudget', useSQLite: true } }, outboundService }] })
  let runtime = new Miniflare(options)
  const post = (path, body) => runtime.dispatchFetch(`https://example.test/api/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  try {
    const search = await post('locations/search', { type: 'city', query: 'Newark' })
    const selected = await post('locations/resolve', { source: 'option', optionRef: (await search.json()).options[0].reference })
    const descriptor = (await selected.json()).descriptor
    await t.test('both sections succeed with paced HTTP, real RPC, city identity and deduplicated attraction categories', async () => {
      const [nearby, attractions] = await Promise.all([post('nearby-cities', { descriptor }), post('attractions', { descriptor })])
      assert.equal(nearby.status, 200, await nearby.clone().text()); assert.equal(attractions.status, 200, await attractions.clone().text())
      const cities = await nearby.json(), places = await attractions.json()
      assert.equal(cities.cities[0].selection.location.place.id, 'boundary-harrison')
      assert.equal(places.places.length, 2)
      assert.deepEqual(places.places.find(place => place.id === 'fixture-memorial').categories, ['parks', 'landmarks'])
      assert.equal(places.meta.partial, false); assert.equal(places.meta.source.name, 'Geoapify')
      assert.equal(attractions.headers.get('Cache-Control'), 'no-store'); assert.equal(calls.length, 8)
      for (let i = 1; i < starts.length; i++) assert.ok(starts[i] - starts[i - 1] >= 1000,
        `Worker dispatch gaps: ${JSON.stringify(starts.slice(1).map((time, index) => time - starts[index]))}; calls: ${JSON.stringify(calls)}`)
      assert.equal((await post('attractions', { descriptor: 'invalid' })).status, 400); assert.equal(calls.length, 8)
      for (const category of ['spas', 'nails']) assert.equal((await post('attractions', { descriptor, category })).status, 400)
      assert.equal(calls.length, 8)
    })
    await t.test('a failed category leaves available places intact without provider retries', async () => {
      failParks = true
      const response = await post('attractions', { descriptor }); assert.equal(response.status, 200)
      const places = await response.json()
      assert.deepEqual(places.meta.unavailable, ['parks']); assert.equal(places.meta.partial, true)
      assert.ok(places.places.some(place => place.id === 'fixture-museum')); assert.equal(calls.length, 12)
    })
    await t.test('venue-linked photo metadata crosses real RPC with credits without consuming Geoapify reservations', async () => {
      includePhoto = true; failParks = false
      const response = await post('attractions', { descriptor }); assert.equal(response.status, 200)
      const places = await response.json(), museum = places.places.find(place => place.id === 'fixture-museum')
      assert.equal(museum.photo.author, 'Fixture Author'); assert.equal(museum.photo.license, 'CC BY-SA 4.0')
      assert.equal(museum.photo.licenseUrl, 'https://creativecommons.org/licenses/by-sa/4.0/')
      assert.deepEqual(mediaCalls, ['www.wikidata.org', 'commons.wikimedia.org'])
      assert.equal(calls.length, 16); includePhoto = false
    })
    await t.test('selected category and a details/Wikipedia photo lookup cross real RPC, charge one lookup and reuse its cached result', async () => {
      detailsOnly = true
      const response = await post('attractions', { descriptor, category: 'museums' }); assert.equal(response.status, 200)
      const data = await response.json(); assert.equal(data.places[0].id, 'details-museum'); assert.equal(calls.length, 17)
      const photo = await post('attractions/photo', { descriptor, placeId: 'details-museum' }); assert.equal(photo.status, 200, await photo.clone().text())
      const result = await photo.json(); assert.equal(result.photo.author, 'Fixture Author'); assert.equal(result.placeId, 'details-museum')
      assert.equal(photo.headers.get('Cache-Control'), 'no-store'); assert.equal(calls.length, 18)
      assert.ok(mediaCalls.includes('en.wikipedia.org'))
      assert.equal((await post('attractions/photo', { descriptor, placeId: 'details-museum' })).status, 200); assert.equal(calls.length, 18)
      assert.equal((await post('attractions/photo', { descriptor, placeId: 'unknown-venue' })).status, 400); assert.equal(calls.length, 18)
    })
    await t.test('an unreferenced venue uses its coordinate-verified article photo through native RPC without an extra Geoapify attempt', async () => {
      articleOnly = true
      const before = calls.length
      const list = await post('attractions', { descriptor, category: 'museums' }); assert.equal(list.status, 200)
      assert.equal((await list.json()).places[0].id, 'article-museum')
      const response = await post('attractions/photo', { descriptor, placeId: 'article-museum' })
      assert.equal(response.status, 200, await response.clone().text())
      const result = await response.json(); assert.equal(result.photo.author, 'Fixture Author')
      assert.equal(result.photo.pageUrl, 'https://commons.wikimedia.org/wiki/File:ArticleFixture.jpg')
      assert.equal(result.diagnostic.status, 'available'); assert.equal(articleQueries, 1)
      assert.equal(calls.length, before + 2) // one category, one exact details; article/media calls are separate
      assert.equal((await post('attractions/photo', { descriptor, placeId: 'article-museum' })).status, 200)
      assert.equal(calls.length, before + 2); assert.equal(articleQueries, 1)
    })
    await t.test('an attraction 429 persists the same cooldown used by search and survives restart', async () => {
      throttle = true; const before = calls.length
      const first = await post('attractions', { descriptor }); assert.equal(first.status, 429)
      assert.equal(first.headers.get('Retry-After'), '60'); assert.equal(calls.length, before + 1)
      await runtime.dispose(); runtime = new Miniflare(options)
      const blocked = await post('locations/search', { type: 'city', query: 'Newark' })
      assert.equal(blocked.status, 429); assert.ok(Number(blocked.headers.get('Retry-After')) > 50); assert.equal(calls.length, before + 1)
    })
  } finally { await runtime.dispose(); rmSync(persistence, { recursive: true, force: true }) }
})
