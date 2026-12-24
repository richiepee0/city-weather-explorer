import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Miniflare, Response, convertV4MiniflareOptions } from 'miniflare'
import { providerPlace, testApiKey, testSecret } from '../worker/location-fixtures.ts'

test('attractions and nearby discovery run together through the existing shared RPC budget', async t => {
  const calls = [], starts = []
  let failParks = false, throttle = false
  const application = readFileSync('.cloudflare/output/v1/workers/default/bundle/index.js', 'utf8')
  const persistence = mkdtempSync(join(tmpdir(), 'attractions-budget-'))
  const bindings = { UPSTREAM_LOOKUPS_ENABLED: 'true', NEARBY_LOOKUPS_ENABLED: 'true', ATTRACTIONS_LOOKUPS_ENABLED: 'true', GEOAPIFY_API_KEY: testApiKey, LOCATION_SIGNING_SECRET: testSecret }
  const feature = (id, name, categories) => ({ properties: { place_id: id, name, country_code: 'us', state_code: 'NJ',
    lat: 40.74, lon: -74.17, categories, ...(categories.some(value => ['entertainment.museum', 'catering.restaurant'].includes(value)) ? { datasource: { raw: { wikidata: 'Q1', wikipedia: 'en:Fixture Museum', image: 'https://commons.wikimedia.org/wiki/File:Fixture.jpg' } } } : {}) } })
  const outboundService = request => {
    const url = new URL(request.url)
    assert.equal(url.origin, 'https://api.geoapify.com'); assert.equal(url.searchParams.get('apiKey'), testApiKey)
    const category = url.searchParams.get('categories') ?? url.pathname
    calls.push(category)
    const dispatchedAt = Number(request.headers.get('X-Test-Dispatched-At'))
    assert.ok(Number.isFinite(dispatchedAt) && dispatchedAt > 0)
    starts.push(dispatchedAt)
    if (url.pathname === '/v2/places') {
      assert.equal(url.searchParams.get('limit'), '20'); assert.equal(url.searchParams.get('offset'), '0')
      if (category.startsWith('populated_place.')) return Response.json({ type: 'FeatureCollection', features: [feature('point-harrison', 'Harrison', ['populated_place.town'])] })
      assert.equal(url.searchParams.get('conditions'), 'named')
      assert.equal(url.searchParams.get('filter'), 'circle:-74.1724,40.7357,24140.16')
      if (throttle) return new Response(null, { status: 429, headers: { 'Retry-After': '60' } })
      if (category === 'leisure.park' && failParks) return new Response(null, { status: 502 })
      if (category === 'catering.restaurant') return Response.json({ type: 'FeatureCollection', features: [feature('fixture-restaurant', 'Fixture Restaurant', ['catering.restaurant'])] })
      if (category === 'entertainment.zoo') return Response.json({ type: 'FeatureCollection', features: [] })
      return Response.json({ type: 'FeatureCollection', features: category === 'entertainment.museum'
        ? [feature('fixture-museum', 'Fixture Museum', ['entertainment.museum'])]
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
    await t.test('media-tagged places stay text-only and restaurants use only one category request', async () => {
      failParks = false; const before = calls.length
      const response = await post('attractions', { descriptor, category: 'restaurants' }); assert.equal(response.status, 200)
      assert.equal(calls.length, before + 1)
      const places = (await response.json()).places; assert.equal(places.length, 1)
      for (const place of places) {
        assert.equal(place.photo, undefined); assert.equal(place.wikipedia, undefined); assert.equal(place.commonsFile, undefined)
      }
      const retired = await post('attractions/photo', { descriptor, placeId: 'fixture-museum' })
      assert.equal(retired.status, 404); assert.equal(retired.headers.get('Cache-Control'), 'no-store')
      assert.equal(calls.length, before + 1)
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
