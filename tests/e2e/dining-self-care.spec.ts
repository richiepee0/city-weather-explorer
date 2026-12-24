import AxeBuilder from '@axe-core/playwright'
import { test, expect } from '@playwright/test'
import { attractionFixture, attractionsFixture } from '../worker/attractions-fixtures'
import { recommendationWeather } from '../worker/recommendations-fixtures'
import { resolvedFixture } from '../worker/weather-fixtures'

test('phone visitors browse restaurants without photo requests while self-care choices stay paused', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const selection = resolvedFixture(), calls: string[] = [], photoRequests: string[] = []
  page.on('request', request => { if (/\/api\/attractions\/photo|wikimedia\.org|wikipedia\.org|wikidata\.org/u.test(request.url())) photoRequests.push(request.url()) })
  await page.route('**/api/locations/search', route => route.fulfill({ json: { options: [{ reference: 'fixture-option', origin: selection.location }], meta: selection.meta } }))
  await page.route('**/api/locations/resolve', route => route.fulfill({ json: selection }))
  await page.route('**/api/weather', route => {
    const weather = recommendationWeather(); weather.hourly.forEach(hour => { hour.precipitationChance = 75 })
    return route.fulfill({ json: weather })
  })
  await page.route('**/api/nearby-cities', route => route.fulfill({ json: { cities: [], meta: { ...selection.meta, radiusMeters: 48280.32, coverageLimited: true, reasons: ['source_coverage'] } } }))
  await page.route('**/api/attractions', route => {
    const { category } = route.request().postDataJSON() as { category?: 'restaurants' | 'spas' | 'nails' }
    calls.push(category ?? 'attractions')
    const data = attractionsFixture()
    if (category) data.places = [attractionFixture(category, { name: `Fixture ${category}`, categories: [category],
      sourceCategories: [category === 'restaurants' ? 'catering.restaurant' : category === 'spas' ? 'service.beauty.spa' : 'service.beauty'] })]
    return route.fulfill({ json: data })
  })
  await page.goto('/'); await page.getByRole('textbox', { name: 'Find your city' }).fill('Newark')
  await page.getByRole('button', { name: 'Search', exact: true }).click(); await page.getByRole('button', { name: 'Newark, NJ →', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Fixture Museum', exact: true })).toBeVisible()
  expect(calls).toEqual(['attractions'])
  const region = page.getByRole('region', { name: 'Places to explore near Newark, NJ', exact: true })
  await expect(region.getByRole('button', { name: /^Spas/ })).toHaveCount(0)
  await expect(region.getByRole('button', { name: /^Manicure & pedicure/ })).toHaveCount(0)
  for (const [label, category] of [['Restaurants', 'restaurants']]) {
    await region.getByRole('button', { name: new RegExp(`^${label}`) }).click()
    await expect(region.getByRole('heading', { name: `Fixture ${category}`, exact: true })).toBeVisible()
    await expect(region.getByText(/Why this fits:/)).toBeVisible()
  }
  await expect(region.getByText(/Confirm opening hours, reservations/)).toBeVisible()
  await region.getByRole('button', { name: /^Restaurants/ }).click()
  await expect(region.getByRole('heading', { name: 'Fixture restaurants', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '°C', exact: true }).click()
  expect(calls).toEqual(['attractions', 'restaurants'])
  expect(photoRequests).toEqual([])
  await expect(region.getByRole('img')).toHaveCount(0)
  await expect(region.getByText(/illustration|venue photo|Wikimedia/i)).toHaveCount(0)
  await expect(region.getByRole('link', { name: 'Get directions to Fixture restaurants on Google Maps', exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
  const audit = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze()
  expect(audit.violations.map(rule => rule.id)).toEqual([])
  await info.attach('dining-self-care-mobile.png', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
})
