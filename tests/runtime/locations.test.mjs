import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { Miniflare, Response, convertV4MiniflareOptions } from 'miniflare'
import { providerPlace, testSecret, testApiKey } from '../worker/location-fixtures.ts'

test('built Worker runs location selection against controlled provider and limiter fixtures', async t => {
  const calls = []
  const runtime = new Miniflare(convertV4MiniflareOptions({
    modules: [
      { type: 'ESModule', path: 'fixture-entry.mjs', contents: `
        import application from './application.mjs';
        // Test-only dependency fixture: this is not shipped with the application.
        const limiter = { async limit({ key }) {
          if (!/^[a-f0-9]{64}$/.test(key)) throw new Error('Expected hashed budget key');
          return { success: true };
        }};
        export default { fetch(request, env, ctx) {
          return application.fetch(request, { ...env, LOCATION_RATE_LIMITER: limiter }, ctx);
        }};
      ` },
      { type: 'ESModule', path: 'application.mjs', contents: readFileSync('.cloudflare/output/v1/workers/default/bundle/index.js', 'utf8') },
    ],
    compatibilityDate: '2026-12-18', cf: false,
    bindings: { UPSTREAM_LOOKUPS_ENABLED: 'true', GEOAPIFY_API_KEY: testApiKey, LOCATION_SIGNING_SECRET: testSecret },
    serviceBindings: { ASSETS: () => new Response('Test has no assets', { status: 404 }) },
    outboundService(request) {
      const url = new URL(request.url)
      assert.equal(url.origin, 'https://api.geoapify.com')
      assert.equal(url.searchParams.get('apiKey'), testApiKey)
      calls.push(url.pathname)
      const zip = url.searchParams.get('type') === 'postcode'
      return Response.json({ results: [providerPlace(zip ? { result_type: 'postcode' } : {})] })
    },
  }))
  const post = (route, body) => runtime.dispatchFetch(`https://example.test/api/locations/${route}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://example.test' }, body: JSON.stringify(body),
  })
  try {
    let reference
    let descriptor
    await t.test('city search parses provider data and issues an option reference', async () => {
      const response = await post('search', { type: 'city', query: 'Newark' })
      assert.equal(response.status, 200, await response.clone().text())
      const data = await response.json()
      assert.equal(data.options[0].origin.place.label, 'Newark, NJ')
      reference = data.options[0].reference
      assert.equal(calls.length, 1)
    })
    await t.test('signed option resolution works in workerd without another provider call', async () => {
      const response = await post('resolve', { source: 'option', optionRef: reference })
      assert.equal(response.status, 200)
      const data = await response.json()
      descriptor = data.descriptor
      assert.equal(data.location.place.city, 'Newark')
      assert.equal(calls.length, 1)
      assert.equal(response.headers.get('Cache-Control'), 'no-store')
    })
    await t.test('ZIP search preserves zeros in the real Worker parser', async () => {
      const response = await post('search', { type: 'zip', query: '07102' })
      assert.equal(response.status, 200)
      assert.equal((await response.json()).options[0].origin.place.postcode, '07102')
    })
    await t.test('device resolution retains submitted coordinates', async () => {
      const coordinates = { lat: 40.74, lon: -74.17 }
      const response = await post('resolve', { source: 'device', coordinates })
      assert.equal(response.status, 200)
      assert.deepEqual((await response.json()).location.place.coordinates, coordinates)
    })
    await t.test('existing origin renewal verifies the descriptor and re-resolves once', async () => {
      const count = calls.length
      const response = await post('resolve', { source: 'renewal', descriptor })
      assert.equal(response.status, 200)
      assert.equal((await response.json()).location.place.city, 'Newark')
      assert.equal(calls.length, count + 1)
    })
    await t.test('malformed input returns a JSON error without calling the intercepted provider', async () => {
      const count = calls.length
      const response = await post('search', { type: 'zip', query: 7102 })
      assert.equal(response.status, 400)
      assert.equal((await response.json()).error.code, 'INVALID_INPUT')
      assert.equal(calls.length, count)
    })
    assert.equal(calls.length, 4)
  } finally { await runtime.dispose() }
})
