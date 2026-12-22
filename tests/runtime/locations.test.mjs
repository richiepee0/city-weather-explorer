import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { test } from 'node:test'
import { Miniflare, Response, convertV4MiniflareOptions } from 'miniflare'
import { providerPlace, testSecret, testApiKey } from '../worker/location-fixtures.ts'

test('built Worker runs location selection against controlled provider and limiter fixtures', async t => {
  const calls = []
  const weatherCalls = []
  let throttle = false
  let weatherThrottle = false
  const persistence = mkdtempSync(join(tmpdir(), 'weather-budget-'))
  const application = readFileSync('.cloudflare/output/v1/workers/default/bundle/index.js', 'utf8')
  const bindings = { UPSTREAM_LOOKUPS_ENABLED: 'true', WEATHER_LOOKUPS_ENABLED: 'true', GEOAPIFY_API_KEY: testApiKey, LOCATION_SIGNING_SECRET: testSecret }
  const outboundService = request => {
    const url = new URL(request.url)
    if (url.origin === 'https://api.open-meteo.com') {
      assert.equal(url.pathname, '/v1/forecast')
      assert.equal(url.searchParams.get('timeformat'), 'unixtime')
      assert.equal(url.searchParams.get('wind_speed_unit'), 'ms')
      weatherCalls.push(url.searchParams.has('current') ? 'current' : 'forecast')
      if (weatherThrottle) return new Response(null, { status: 429, headers: { 'Retry-After': '60' } })
      if (url.searchParams.has('current')) return Response.json({
        current_units: { time: 'unixtime', temperature_2m: '°C', apparent_temperature: '°C', relative_humidity_2m: '%', wind_speed_10m: 'm/s' },
        current: { time: Math.floor(Date.now() / 1000), temperature_2m: 10, apparent_temperature: 8, relative_humidity_2m: 65, wind_speed_10m: 5, weather_code: 2, is_day: 1 },
      })
      const wantsFeelsLike = url.searchParams.get('hourly').split(',').includes('apparent_temperature')
      const midnight = Math.floor(Date.now() / 86400000) * 86400
      const time = Array.from({ length: 216 }, (_, index) => midnight - 86400 + index * 3600)
      return Response.json({ hourly_units: { time: 'unixtime', temperature_2m: '°C', precipitation_probability: '%', wind_speed_10m: 'm/s', ...(wantsFeelsLike ? { apparent_temperature: '°C' } : {}) },
        hourly: { time, temperature_2m: time.map(() => 10), precipitation_probability: time.map(() => 20), weather_code: time.map(() => 2), wind_speed_10m: time.map(() => 5), ...(wantsFeelsLike ? { apparent_temperature: time.map(() => 8) } : {}) } })
    }
    assert.equal(url.origin, 'https://api.geoapify.com')
    assert.equal(url.searchParams.get('apiKey'), testApiKey)
    calls.push(url.pathname)
    if (throttle) return new Response(null, { status: 429, headers: { 'Retry-After': '60' } })
    const zip = url.searchParams.get('type') === 'postcode'
    return Response.json({ results: [providerPlace(zip ? { result_type: 'postcode' } : {})] })
  }
  const options = convertV4MiniflareOptions({
    resourcePersistencePath: persistence,
    workers: [{
    name: 'web',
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
      { type: 'ESModule', path: 'application.mjs', contents: application },
    ],
    compatibilityDate: '2026-12-18', cf: false,
    bindings,
    durableObjects: { GEOAPIFY_BUDGET: { className: 'GeoapifyBudget', scriptName: 'budget-host', useSQLite: true },
      WEATHER_BUDGET: { className: 'GeoapifyBudget', scriptName: 'budget-host', useSQLite: true } },
    serviceBindings: { ASSETS: () => new Response('Test has no assets', { status: 404 }) },
    outboundService,
    }, {
      name: 'budget-host', compatibilityDate: '2026-12-18', cf: false, bindings,
      modules: [{ type: 'ESModule', path: 'budget-host.mjs', contents: application }],
      durableObjects: { GEOAPIFY_BUDGET: { className: 'GeoapifyBudget', useSQLite: true } },
      outboundService,
    }],
  })
  let runtime = new Miniflare(options)
  const post = (route, body) => runtime.dispatchFetch(`https://example.test/api/locations/${route}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://example.test' }, body: JSON.stringify(body),
  })
  const postWeather = body => runtime.dispatchFetch('https://example.test/api/weather', {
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
    await t.test('different visitors share the same durable pacing allowance', async () => {
      const responses = await Promise.all(['192.0.2.1', '192.0.2.2'].map(ip => runtime.dispatchFetch('https://example.test/api/locations/search', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip },
        body: JSON.stringify({ type: 'city', query: 'Newark' }),
      })))
      assert.deepEqual(responses.map(response => response.status), [429, 429])
      assert.equal(calls.length, 1)
    })
    await t.test('full weather uses verified origin, actual Durable Object RPC and bounded provider fixtures', async () => {
      const response = await postWeather({ descriptor, scope: 'full' })
      assert.equal(response.status, 200, await response.clone().text())
      const data = await response.json()
      assert.equal(data.current.temperatureC, 10)
      assert.equal(data.timeZone, 'America/New_York')
      assert.equal(data.hourly.length, 216)
      assert.equal(Object.hasOwn(data.hourly[0], 'feelsLikeC'), false)
      assert.equal(data.source.name, 'Open-Meteo')
      assert.equal(response.headers.get('Cache-Control'), 'no-store')
      assert.deepEqual(weatherCalls.sort(), ['current', 'forecast'])
      assert.equal(calls.length, 1)
    })
    await t.test('ZIP search preserves zeros in the real Worker parser', async () => {
      await setTimeout(1050)
      const response = await post('search', { type: 'zip', query: '07102' })
      assert.equal(response.status, 200)
      assert.equal((await response.json()).options[0].origin.place.postcode, '07102')
    })
    await t.test('current-only weather makes one provider request and invalid descriptors make none', async () => {
      const before = weatherCalls.length
      const response = await postWeather({ descriptor, scope: 'current' })
      assert.equal(response.status, 200, await response.clone().text())
      assert.equal((await response.json()).hourly.length, 0)
      assert.equal(weatherCalls.length, before + 1)
      assert.equal((await postWeather({ descriptor: 'invalid-reference', scope: 'full' })).status, 400)
      assert.equal(weatherCalls.length, before + 1)
    })
    await t.test('opt-in hourly feels-like survives the built Worker and RPC without extra provider attempts', async () => {
      await setTimeout(1050)
      const before = weatherCalls.length
      const response = await postWeather({ descriptor, scope: 'full', hourlyFeelsLike: true })
      assert.equal(response.status, 200, await response.clone().text())
      const data = await response.json()
      assert.equal(data.hourly.length, 216)
      assert.equal(data.hourly[0].feelsLikeC, 8)
      assert.equal(weatherCalls.length, before + 2)
      assert.equal((await postWeather({ descriptor, scope: 'current', hourlyFeelsLike: true })).status, 400)
      assert.equal(weatherCalls.length, before + 2)
    })
    await t.test('device resolution retains submitted coordinates', async () => {
      await setTimeout(1050)
      const coordinates = { lat: 40.74, lon: -74.17 }
      const response = await post('resolve', { source: 'device', coordinates })
      assert.equal(response.status, 200)
      assert.deepEqual((await response.json()).location.place.coordinates, coordinates)
    })
    await t.test('existing origin renewal verifies the descriptor and re-resolves once', async () => {
      await setTimeout(1050)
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
    await t.test('weather provider throttling is shared separately from Geoapify accounting', async () => {
      weatherThrottle = true
      const response = await postWeather({ descriptor, scope: 'full' })
      assert.equal(response.status, 429)
      assert.equal(response.headers.get('Retry-After'), '60')
      assert.equal(weatherCalls.length, 7)
      assert.equal(calls.length, 4)
    })
    await t.test('provider throttling survives a full workerd restart using SQLite state', async () => {
      await setTimeout(1050)
      throttle = true
      const first = await post('search', { type: 'city', query: 'Newark' })
      assert.equal(first.status, 429)
      assert.equal(first.headers.get('Retry-After'), '60')
      assert.equal(calls.length, 5)
      await runtime.dispose()
      runtime = new Miniflare(options)
      const second = await post('search', { type: 'city', query: 'Newark' })
      assert.equal(second.status, 429)
      assert.ok(Number(second.headers.get('Retry-After')) > 50)
      assert.equal(calls.length, 5)
      const weather = await postWeather({ descriptor, scope: 'full' })
      assert.equal(weather.status, 429)
      assert.ok(Number(weather.headers.get('Retry-After')) > 45)
      assert.equal(weatherCalls.length, 7)
    })
  } finally { await runtime.dispose(); rmSync(persistence, { recursive: true, force: true }) }
})

