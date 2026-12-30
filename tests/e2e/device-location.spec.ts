import type { LocationResolveResponse } from '../../shared/contracts/location'
import { expect, test, type Page } from '@playwright/test'
import { recommendationAttractions, recommendationWeather } from '../worker/recommendations-fixtures'
import { nearbyFixture } from '../worker/nearby-fixtures'
import { resolvedFixture } from '../worker/weather-fixtures'

async function positionFixture(page: Page, browserName: string, latitude: number, longitude: number) {
  // Chromium exercises the native Playwright position override. Firefox/WebKit
  // use a deterministic callback because their emulation returns a position
  // rejected by the application's current-position validation. The same UI and
  // resolve request are exercised; real device acquisition remains manual.
  if (browserName === 'chromium') return
  await page.addInitScript(({ latitude, longitude }) => {
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: {
      getCurrentPosition(success: PositionCallback) {
        queueMicrotask(() => success({ timestamp: Date.now(), coords: { latitude, longitude, accuracy: 50, altitude: null, altitudeAccuracy: null, heading: null, speed: null }, toJSON() { return {} } } as GeolocationPosition))
      },
    } })
  }, { latitude, longitude })
}

test('a one-time emulated browser position loads the full dashboard with keyboard access at 320px', async ({ page, context, browserName }) => {
  await context.grantPermissions(['geolocation'])
  await context.setGeolocation({ latitude: 40.74, longitude: -74.17, accuracy: 50 })
  await positionFixture(page, browserName, 40.74, -74.17)
  const selected: LocationResolveResponse = resolvedFixture(); selected.location.kind = 'device'; selected.location.place.coordinates = { lat: 40.74, lon: -74.17 }
  let resolves = 0, weatherCalls = 0, attractionCalls = 0
  await page.route('**/api/locations/resolve', route => {
    resolves++; expect(route.request().postDataJSON()).toEqual({ source: 'device', coordinates: { lat: 40.74, lon: -74.17 } })
    expect(new URL(route.request().url()).search).toBe(''); return route.fulfill({ json: selected })
  })
  await page.route('**/api/weather', route => {
    weatherCalls++; const weather = recommendationWeather(); weather.hourly.forEach(hour => { hour.precipitationChance = 70 }); return route.fulfill({ json: weather })
  })
  await page.route('**/api/nearby-cities', route => route.fulfill({ json: { ...nearbyFixture(), cities: [] } }))
  await page.route('**/api/attractions', route => { attractionCalls++; return route.fulfill({ json: recommendationAttractions() }) })
  await page.setViewportSize({ width: 320, height: 800 }); await page.goto('/')
  await expect(page.getByText('Service available', { exact: true })).toBeVisible()
  expect(resolves).toBe(0); expect(weatherCalls).toBe(0); expect(attractionCalls).toBe(0)
  await expect(page.getByRole('button', { name: 'Use my location', exact: true })).toHaveAccessibleDescription(/Geoapify receives it.*Open-Meteo/)
  await page.getByRole('button', { name: 'Use my location', exact: true }).focus(); await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'Weather in Newark, NJ' })).toBeFocused()
  await expect(page.getByText(/Using your device location, which may be approximate/)).toBeVisible()
  await expect(page.getByText('Good weather fit · Possible indoor visit', { exact: true })).toBeVisible()
  expect(resolves).toBe(1); expect(weatherCalls).toBe(1); expect(attractionCalls).toBe(1)
  await page.getByRole('button', { name: '°C', exact: true }).click()
  await page.getByRole('button', { name: 'Nearest first', exact: true }).click()
  expect(resolves).toBe(1); expect(weatherCalls).toBe(1); expect(attractionCalls).toBe(1)
  await page.getByRole('button', { name: 'Nearby cities', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Nearby cities', exact: true })).toBeVisible()
  expect(await page.evaluate(() => Object.keys(localStorage))).toEqual(['cwe.units'])
  expect(await page.evaluate(() => sessionStorage.length)).toBe(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect(new URL(page.url()).search).toBe('')
  await page.reload(); await expect(page.getByRole('button', { name: 'Use my location', exact: true })).toBeVisible()
  await expect(page.getByText('Service available', { exact: true })).toBeVisible()
  expect(resolves).toBe(1); expect(weatherCalls).toBe(1); expect(attractionCalls).toBe(1)
})

test('denied browser permission offers manual search without resolving or requesting dependent data', async ({ page, context }) => {
  await context.grantPermissions([])
  let resolves = 0
  await page.route('**/api/locations/resolve', route => { resolves++; return route.fulfill({ status: 500, json: {} }) })
  const selected = resolvedFixture()
  await page.route('**/api/locations/search', route => route.fulfill({ json: { options: [{ reference: 'option', origin: selected.location }], meta: selected.meta } }))
  await page.goto('/'); await page.getByRole('button', { name: 'Use my location', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('permission was denied or blocked')
  expect(resolves).toBe(0)
  await page.getByRole('textbox', { name: 'Find your city' }).fill('07102')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Newark, NJ →', exact: true })).toBeVisible()
  expect(resolves).toBe(0)
})

test('an unsupported resolved origin remains recoverable with no weather or attraction requests', async ({ page, context, browserName }) => {
  await context.grantPermissions(['geolocation'])
  await context.setGeolocation({ latitude: 5.6, longitude: -.2, accuracy: 50 })
  await positionFixture(page, browserName, 5.6, -.2)
  let resolves = 0, dependents = 0
  await page.route('**/api/locations/resolve', route => {
    resolves++; return route.fulfill({ status: 422, json: { error: { code: 'UNSUPPORTED_LOCATION' } } })
  })
  await page.route(/\/api\/(?:weather|nearby-cities|attractions)$/, route => { dependents++; return route.fulfill({ status: 500, json: {} }) })
  await page.goto('/'); await page.getByRole('button', { name: 'Use my location', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('outside supported coverage')
  await expect(page.getByRole('button', { name: 'Search', exact: true })).toBeEnabled()
  await expect(page.getByRole('button', { name: 'Use my location', exact: true })).toBeEnabled()
  expect(resolves).toBe(1); expect(dependents).toBe(0)
})
