import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { attractionsFixture } from '../worker/attractions-fixtures'
import { nearbyFixture } from '../worker/nearby-fixtures'
import { resolvedFixture, weatherFixture } from '../worker/weather-fixtures'

async function setup(page: Page) {
  const selection = resolvedFixture()
  await page.route('**/api/locations/search', route => route.fulfill({ json: { options: [{ reference: 'option', origin: selection.location }], meta: selection.meta } }))
  await page.route('**/api/locations/resolve', route => route.fulfill({ json: selection }))
  await page.route('**/api/weather', route => {
    const data = weatherFixture(Date.now()), { scope } = route.request().postDataJSON() as { scope: 'full' | 'current' }
    data.scope = scope; if (scope === 'current') data.hourly = []
    return route.fulfill({ json: data })
  })
  await page.goto('/'); await page.getByRole('textbox', { name: 'Find your city' }).fill('Newark')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByRole('button', { name: 'Newark, NJ →', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Weather in Newark, NJ' })).toBeFocused()
}

test('phone startup loads weather and places but defers nearby code and requests until opened after places settle', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const modules: string[] = []; let nearbyCalls = 0, places = 0, finish!: () => void
  page.on('request', request => { if (/NearbyPanel(?:-|\.tsx)/u.test(request.url())) modules.push(request.url()) })
  await page.route('**/api/attractions', async route => {
    places++; await new Promise<void>(resolve => { finish = resolve })
    await route.fulfill({ json: attractionsFixture() })
  })
  await page.route('**/api/nearby-cities', route => {
    nearbyCalls++; const data = nearbyFixture(); data.cities = data.cities.slice(0, 1)
    return route.fulfill({ json: data })
  })
  await setup(page); await expect(page.getByText('11 mph', { exact: true })).toBeVisible()
  await expect.poll(() => typeof finish).toBe('function')
  expect(nearbyCalls).toBe(0); expect(modules).toEqual([])
  const nearby = page.getByRole('button', { name: 'Nearby cities', exact: true })
  await expect(nearby).toHaveAttribute('aria-expanded', 'false')
  await nearby.focus(); await page.keyboard.press('Enter')
  await expect(page.getByText(/will load when your place search finishes/)).toBeVisible()
  expect(nearbyCalls).toBe(0); expect(modules).toEqual([])
  finish()
  const panel = page.getByRole('complementary', { name: 'Nearby cities', exact: true })
  await expect(panel.getByText('50°F', { exact: true })).toBeVisible()
  await expect(panel.getByRole('heading', { name: 'Nearby cities', exact: true })).toBeFocused()
  expect(nearbyCalls).toBe(1); expect(places).toBe(1)
  await expect(page.getByRole('region', { name: 'Places to explore near Newark, NJ', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Things to do', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Fixture Museum', exact: true })).toBeVisible()
  await expect(panel).toHaveCount(0)
  expect(nearbyCalls).toBe(1); expect(places).toBe(1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  const audit = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze()
  expect(audit.violations.map(rule => rule.id)).toEqual([])
})

test('incomplete nearby discovery never claims an empty area or erases previously verified cities', async ({ page }) => {
  let calls = 0
  await page.route('**/api/attractions', route => route.fulfill({ json: attractionsFixture() }))
  await page.route('**/api/nearby-cities', route => {
    const data = nearbyFixture(); data.cities = data.cities.slice(0, 1)
    calls++
    return route.fulfill({ json: calls === 2 ? data : { ...data, cities: [], meta: { ...data.meta, partial: true, reasons: ['source_coverage', 'deadline'] } } })
  })
  await setup(page); await page.getByRole('button', { name: 'Nearby cities', exact: true }).click()
  const panel = page.getByRole('complementary', { name: 'Nearby cities', exact: true })
  await expect(panel.getByText(/did not finish in time/)).toBeVisible()
  await expect(panel.getByText(/No verified nearby cities/)).toHaveCount(0)
  expect(calls).toBe(1)
  await page.getByRole('button', { name: '°C', exact: true }).click(); expect(calls).toBe(1)
  await panel.getByRole('button', { name: 'Refresh cities', exact: true }).click()
  await expect(panel.getByRole('heading', { name: 'Harrison, NJ', exact: true })).toBeVisible()
  await panel.getByRole('button', { name: 'Refresh cities', exact: true }).click()
  await expect(panel.getByText(/Showing previously verified cities/)).toBeVisible()
  await expect(panel.getByRole('heading', { name: 'Harrison, NJ', exact: true })).toBeVisible()
  await expect(panel.getByText(/No verified nearby cities/)).toHaveCount(0)
  expect(calls).toBe(3)
})

test('a discovery module download failure leaves weather and recovery controls usable', async ({ page }) => {
  await page.route(/\/src\/features\/nearby\/NearbyPanel\.tsx(?:\?|$)/u, route => route.abort('failed'))
  await page.route('**/api/attractions', route => route.fulfill({ json: attractionsFixture() }))
  await setup(page); await page.getByRole('button', { name: 'Nearby cities', exact: true }).click()
  await expect(page.getByRole('alert')).toHaveText('This section could not open. Your weather is still available. Reload the page to try again.')
  await expect(page.getByText('11 mph', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Weather', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Weather in Newark, NJ', exact: true })).toBeFocused()
})
