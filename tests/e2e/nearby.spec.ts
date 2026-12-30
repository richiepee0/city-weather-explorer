import { expect, test } from '@playwright/test'
import { nearbyFixture } from '../worker/nearby-fixtures'
import { attractionsFixture } from '../worker/attractions-fixtures'
import { resolvedFixture, weatherFixture } from '../worker/weather-fixtures'

test('nearby comparison supports keyboard city switching and shared units at 320px', async ({ page }) => {
  const selection = resolvedFixture(), nearby = nearbyFixture()
  const scopes: string[] = []
  let discoveries = 0
  await page.route('**/api/locations/search', route => route.fulfill({ json: { options: [{ reference: 'option', origin: selection.location }], meta: selection.meta } }))
  await page.route('**/api/locations/resolve', route => route.fulfill({ json: selection }))
  await page.route('**/api/attractions', route => route.fulfill({ json: { ...attractionsFixture(), places: [] } }))
  await page.route('**/api/nearby-cities', route => { discoveries++; return route.fulfill({ json: discoveries === 1 ? nearby : { ...nearby, cities: [] } }) })
  await page.route('**/api/weather', route => {
    const body = route.request().postDataJSON() as { scope: 'full' | 'current'; descriptor: string }
    scopes.push(body.scope)
    if (body.descriptor === 'fixture-Kearny') return route.fulfill({ status: 502, json: { error: { code: 'PROVIDER_UNAVAILABLE', message: 'Card unavailable.' } } })
    const data = weatherFixture(Date.now()); data.scope = body.scope; if (body.scope === 'current') data.hourly = []
    return route.fulfill({ json: data })
  })
  await page.setViewportSize({ width: 320, height: 800 }); await page.goto('/')
  await page.getByRole('textbox', { name: 'Find your city' }).fill('Newark')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByRole('button', { name: 'Newark, NJ →', exact: true }).click()
  await page.getByRole('button', { name: 'Nearby cities', exact: true }).click()
  const panel = page.getByRole('complementary', { name: 'Nearby cities' })
  await expect(panel.getByText('50°F', { exact: true })).toBeVisible()
  await expect(panel.getByText(/Card unavailable/)).toBeVisible()
  expect(scopes).toEqual(['full', 'current', 'current'])
  await page.getByRole('button', { name: '°C', exact: true }).click()
  await expect(panel.getByText('10°C', { exact: true })).toBeVisible()
  await expect(panel.getByText('1.6 km straight-line', { exact: true })).toBeVisible()
  expect(discoveries).toBe(1); expect(scopes).toHaveLength(3)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await panel.getByRole('button', { name: 'Explore Harrison' }).focus(); await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'Weather in Harrison, NJ' })).toBeFocused()
  await page.getByRole('button', { name: 'Nearby cities', exact: true }).click()
  await expect(page.getByText(/No verified nearby cities/)).toBeVisible()
  await expect.poll(() => scopes.filter(scope => scope === 'full')).toHaveLength(2)
  expect(await page.evaluate(() => Object.keys(localStorage))).toEqual(['cwe.units'])
  expect(page.url()).not.toContain('fixture-')
})

test('default built API validates nearby requests and leaves provider access disabled', async ({ request }) => {
  expect((await request.post('/api/nearby-cities', { data: { descriptor: 'fixture' } })).status()).toBe(503)
  expect((await request.post('/api/nearby-cities', { data: { coordinates: { lat: 40, lon: -74 } } })).status()).toBe(400)
})
