import { expect, test } from '@playwright/test'
import { resolvedFixture, weatherFixture } from '../worker/weather-fixtures'
import { nearbyFixture } from '../worker/nearby-fixtures'
import { attractionsFixture } from '../worker/attractions-fixtures'

test('selected city displays weather, unit conversion and refresh recovery on a narrow screen', async ({ page }) => {
  const selection = resolvedFixture()
  let calls = 0
  let failRefresh = false
  await page.route('**/api/locations/search', route => route.fulfill({ json: {
    options: [{ reference: 'fixture-option', origin: selection.location }], meta: selection.meta,
  } }))
  await page.route('**/api/locations/resolve', route => route.fulfill({ json: selection }))
  await page.route('**/api/attractions', route => route.fulfill({ json: { ...attractionsFixture(), places: [] } }))
  await page.route('**/api/nearby-cities', route => route.fulfill({ json: { ...nearbyFixture(), cities: [] } }))
  await page.route('**/api/weather', route => {
    calls++
    return failRefresh ? route.fulfill({ status: 502, json: { error: { code: 'PROVIDER_UNAVAILABLE', message: 'Weather is temporarily unavailable.' } } })
      : route.fulfill({ json: weatherFixture(Date.now()) })
  })
  await page.setViewportSize({ width: 320, height: 800 })
  await page.goto('/')
  await page.getByRole('textbox', { name: 'Find your city' }).fill('Newark')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByRole('button', { name: 'Newark, NJ →', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Weather in Newark, NJ' })).toBeVisible()
  await expect(page.getByText('11 mph', { exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Next 24 hours' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Seven-day outlook' })).toBeVisible()
  const loadedCalls = calls
  expect(loadedCalls).toBe(1)
  await page.getByRole('button', { name: '°C', exact: true }).click()
  await expect(page.getByText('18 km/h', { exact: true })).toBeVisible()
  expect(calls).toBe(loadedCalls)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  failRefresh = true
  await page.getByRole('button', { name: 'Refresh weather' }).click()
  await expect(page.getByRole('alert')).toContainText('Showing previously retrieved weather')
  await expect(page.getByText('18 km/h', { exact: true })).toBeVisible()
})

test('the default runtime validates weather input and keeps live traffic disabled', async ({ request }) => {
  const disabled = await request.post('/api/weather', { data: { descriptor: 'fixture-origin', scope: 'full' } })
  expect(disabled.status()).toBe(503)
  const invalid = await request.post('/api/weather', { data: { coordinates: { lat: 40, lon: -74 } } })
  expect(invalid.status()).toBe(400)
})
