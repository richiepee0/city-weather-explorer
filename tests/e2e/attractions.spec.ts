import { expect, test } from '@playwright/test'
import { attractionsFixture } from '../worker/attractions-fixtures'
import { nearbyFixture } from '../worker/nearby-fixtures'
import { resolvedFixture, weatherFixture } from '../worker/weather-fixtures'

test('attraction categories, links, units, recovery and city switching work at 320px', async ({ page }) => {
  const selection = resolvedFixture(), nearby = nearbyFixture()
  nearby.cities = nearby.cities.slice(0, 1)
  let attractionCalls = 0, failRefresh = false
  const weatherScopes: string[] = []
  await page.route('**/api/locations/search', route => route.fulfill({ json: { options: [{ reference: 'option', origin: selection.location }], meta: selection.meta } }))
  await page.route('**/api/locations/resolve', route => route.fulfill({ json: selection }))
  await page.route('**/api/nearby-cities', route => route.fulfill({ json: nearby }))
  await page.route('**/api/weather', route => {
    const body = route.request().postDataJSON() as { scope: 'full' | 'current' }; weatherScopes.push(body.scope)
    const data = weatherFixture(Date.now()); data.scope = body.scope; if (body.scope === 'current') data.hourly = []
    return route.fulfill({ json: data })
  })
  await page.route('**/api/attractions', route => {
    attractionCalls++
    return failRefresh ? route.fulfill({ status: 502, json: { error: { code: 'PROVIDER_UNAVAILABLE', message: 'Fixture places unavailable.' } } })
      : route.fulfill({ json: attractionsFixture() })
  })
  await page.setViewportSize({ width: 320, height: 800 }); await page.goto('/')
  await page.getByRole('textbox', { name: 'Find your city' }).fill('Newark')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByRole('button', { name: 'Newark, NJ →', exact: true }).click()
  const places = page.getByRole('region', { name: 'Places to explore near Newark, NJ' })
  await expect(places.getByRole('heading', { name: 'Fixture Museum', exact: true })).toBeVisible()
  await places.getByRole('button', { name: /^Parks/ }).focus(); await page.keyboard.press('Enter')
  await expect(places.getByRole('heading', { name: 'Fixture Museum', exact: true })).toHaveCount(0)
  await expect(places.getByRole('heading', { name: 'Fixture Park', exact: true })).toBeVisible()
  await expect(places.getByRole('heading', { name: 'Fixture Memorial', exact: true })).toBeVisible()
  expect(attractionCalls).toBe(1)
  await page.getByRole('button', { name: '°C', exact: true }).click()
  await expect(places.getByText('3.2 km straight-line', { exact: true })).toBeVisible()
  const directions = places.getByRole('link', { name: 'Get directions to Fixture Park on Google Maps' })
  const href = await directions.getAttribute('href')
  expect(new URL(href!).searchParams.has('origin')).toBe(false); expect(href).not.toContain('fixture-')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  failRefresh = true; await places.getByRole('button', { name: 'Refresh places', exact: true }).click()
  await expect(places.getByRole('alert')).toContainText('showing previously retrieved places')
  await expect(places.getByRole('heading', { name: 'Fixture Park', exact: true })).toBeVisible()
  failRefresh = false
  await page.getByRole('button', { name: 'Nearby cities', exact: true }).click()
  await page.getByRole('button', { name: 'Explore Harrison', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Weather in Harrison, NJ' })).toBeFocused()
  const next = page.getByRole('region', { name: 'Places to explore near Harrison, NJ' })
  await expect(next.getByRole('heading', { name: 'Fixture Museum', exact: true })).toBeVisible()
  expect(attractionCalls).toBe(3)
  expect(await page.evaluate(() => Object.keys(localStorage))).toEqual(['cwe.units'])
  await expect.poll(() => weatherScopes.filter(scope => scope === 'full')).toHaveLength(2)
})

test('default attraction API validates the request and leaves real provider traffic disabled', async ({ request }) => {
  expect((await request.post('/api/attractions', { data: { descriptor: 'fixture' } })).status()).toBe(503)
  expect((await request.post('/api/attractions', { data: { coordinates: { lat: 40, lon: -74 } } })).status()).toBe(400)
})
