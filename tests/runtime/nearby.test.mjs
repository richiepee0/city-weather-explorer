import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Miniflare, Response, convertV4MiniflareOptions } from 'miniflare'
import { providerPlace, testApiKey, testSecret } from '../worker/location-fixtures.ts'

test('nearby discovery uses real RPC, the existing durable allowance and controlled provider HTTP', async t => {
  const calls = [], started = []
  let limited = false
  const application = readFileSync('.cloudflare/output/v1/workers/default/bundle/index.js', 'utf8')
  const persistence = mkdtempSync(join(tmpdir(), 'nearby-budget-'))
  const bindings = { UPSTREAM_LOOKUPS_ENABLED: 'true', NEARBY_LOOKUPS_ENABLED: 'true', GEOAPIFY_API_KEY: testApiKey, LOCATION_SIGNING_SECRET: testSecret }
  const outboundService = request => {
    const url = new URL(request.url)
    assert.equal(url.origin, 'https://api.geoapify.com')
    assert.equal(url.searchParams.get('apiKey'), testApiKey)
    calls.push(url.pathname)
    const dispatchedAt = Number(request.headers.get('X-Test-Dispatched-At'))
    assert.ok(Number.isFinite(dispatchedAt) && dispatchedAt > 0)
    started.push(dispatchedAt)
    if (url.pathname === '/v2/places') {
      assert.equal(url.searchParams.get('limit'), '20'); assert.equal(url.searchParams.get('offset'), '0')
      if (limited) return new Response(null, { status: 429, headers: { 'Retry-After': '60' } })
      return Response.json({ type: 'FeatureCollection', features: [{ properties: { place_id: 'point-harrison', country_code: 'us', state_code: 'NJ',
        categories: ['populated_place.town'], lat: 40.746, lon: -74.156 } }] })
    }
    assert.ok(['/v1/geocode/search', '/v1/geocode/reverse'].includes(url.pathname))
    const harrison = url.searchParams.get('lat') === '40.746'
    return Response.json({ results: [providerPlace(harrison ? { place_id: 'boundary-harrison', city: 'Harrison', lat: 40.746, lon: -74.156 } : { place_id: 'boundary-newark' })] })
  }
  const options = convertV4MiniflareOptions({ resourcePersistencePath: persistence, workers: [{ name: 'web',
    compatibilityDate: '2026-12-18', cf: false, bindings,
    modules: [{ type: 'ESModule', path: 'fixture-entry.mjs', contents: `import application from './application.mjs';
      export default { fetch(request, env, ctx) { return application.fetch(request, { ...env, LOCATION_RATE_LIMITER: { async limit() { return { success: true } } } }, ctx) } };` },
      { type: 'ESModule', path: 'application.mjs', contents: application }],
    durableObjects: { GEOAPIFY_BUDGET: { className: 'GeoapifyBudget', scriptName: 'budget-host', useSQLite: true } },
    serviceBindings: { ASSETS: () => new Response('No assets', { status: 404 }) }, outboundService,
  }, { name: 'budget-host', compatibilityDate: '2026-12-18', cf: false, bindings,
    modules: [{ type: 'ESModule', path: 'budget-host.mjs', contents: `
      import { GeoapifyBudget } from './budget-application.mjs';
      // Test-only Worker dispatch timing, excluding host callback scheduling.
      const nativeFetch = globalThis.fetch.bind(globalThis);
      globalThis.fetch = (input, init) => {
        const request = new Request(input, init);
        request.headers.set('X-Test-Dispatched-At', String(Date.now()));
        return nativeFetch(request);
      };
      export { GeoapifyBudget };
    ` }, { type: 'ESModule', path: 'budget-application.mjs', contents: application }],
    durableObjects: { GEOAPIFY_BUDGET: { className: 'GeoapifyBudget', useSQLite: true } }, outboundService }] })
  let runtime = new Miniflare(options)
  const post = (path, body) => runtime.dispatchFetch(`https://example.test/api/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  try {
    const searched = await post('locations/search', { type: 'city', query: 'Newark' })
    assert.equal(searched.status, 200)
    const selected = await post('locations/resolve', { source: 'option', optionRef: (await searched.json()).options[0].reference })
    const descriptor = (await selected.json()).descriptor
    await t.test('normalizes point identity, issues selectable descriptors, and paces every outbound call', async () => {
      const response = await post('nearby-cities', { descriptor })
      assert.equal(response.status, 200, await response.clone().text())
      const result = await response.json()
      assert.equal(result.cities[0].selection.location.place.id, 'boundary-harrison')
      assert.equal(result.cities[0].selection.location.kind, 'city')
      assert.ok(result.cities[0].distanceMeters > 1000 && result.cities[0].distanceMeters < 3000)
      assert.equal(result.meta.coverageLimited, true); assert.equal(response.headers.get('Cache-Control'), 'no-store')
      assert.equal(calls.length, 4)
      for (let i = 1; i < started.length; i++) assert.ok(started[i] - started[i - 1] >= 1000,
        `Worker dispatch gaps: ${JSON.stringify(started.slice(1).map((time, index) => time - started[index]))}`)
      const invalid = await post('nearby-cities', { descriptor: 'invalid' })
      assert.equal(invalid.status, 400); assert.equal(calls.length, 4)
    })
    await t.test('Places throttling preserves partial data and pauses ordinary geocoding across restart', async () => {
      limited = true
      const response = await post('nearby-cities', { descriptor })
      assert.equal(response.status, 200)
      const result = await response.json()
      assert.equal(result.meta.partial, true); assert.equal(result.meta.retryAfterSeconds, 60)
      assert.ok(result.meta.reasons.includes('rate_limited')); assert.equal(calls.length, 6)
      await runtime.dispose(); runtime = new Miniflare(options)
      const search = await post('locations/search', { type: 'city', query: 'Newark' })
      assert.equal(search.status, 429); assert.ok(Number(search.headers.get('Retry-After')) > 50)
      assert.equal(calls.length, 6)
    })
  } finally { await runtime.dispose(); rmSync(persistence, { recursive: true, force: true }) }
})
