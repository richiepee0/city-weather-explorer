import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { attractionFixture, attractionsFixture } from '../worker/attractions-fixtures'
import { recommendationWeather } from '../worker/recommendations-fixtures'
import { nearbyFixture } from '../worker/nearby-fixtures'
import { resolvedFixture } from '../worker/weather-fixtures'

const imageUrl = 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Fixture.jpg/640px-Fixture.jpg'
async function setup(page: Page, brokenPhoto = false) {
  const selection = resolvedFixture(), data = attractionsFixture(), calls = { weather: 0, places: 0 }
  data.places = [attractionFixture('museum', { name: 'Fixture Museum', distanceMeters: 1000,
    photo: { url: imageUrl, pageUrl: 'https://commons.wikimedia.org/wiki/File:Fixture.jpg', author: 'Fixture Author', license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/' } }),
  attractionFixture('museum-boundary', { name: 'THE FIXTURE MUSEUM', distanceMeters: 1020, coordinates: { lat: 40.7402, lon: -74.17 }, categories: ['landmarks'], sourceCategories: ['tourism.attraction'] }),
  attractionFixture('zoo', { name: 'Fixture Zoo', distanceMeters: 500, categories: ['zoos'], sourceCategories: ['entertainment.zoo'] }),
  attractionFixture('park', { name: 'Fixture Park', distanceMeters: 700, categories: ['parks'], sourceCategories: ['leisure.park'] })]
  await page.route('**/api/locations/search', route => route.fulfill({ json: { options: [{ reference: 'fixture-option', origin: selection.location }], meta: selection.meta } }))
  await page.route('**/api/locations/resolve', route => route.fulfill({ json: selection }))
  await page.route('**/api/weather', route => {
    calls.weather++; const weather = recommendationWeather(); weather.hourly.forEach(hour => { hour.precipitationChance = 75 })
    return route.fulfill({ json: weather })
  })
  await page.route('**/api/attractions', route => { calls.places++; return route.fulfill({ json: data }) })
  await page.route('**/api/nearby-cities', route => route.fulfill({ json: { ...nearbyFixture(), cities: [] } }))
  await page.route(imageUrl, route => brokenPhoto ? route.fulfill({ status: 404 }) : route.fulfill({ contentType: 'image/png',
    body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64') }))
  await page.goto('/'); await page.getByRole('textbox', { name: 'Find your city' }).fill('Newark')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByRole('button', { name: 'Newark, NJ →', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Fixture Museum', exact: true })).toBeVisible()
  return calls
}

test('mobile planning shows unique explained choices, credited imagery and local zoo filters with an optional seven-day outlook', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 }); const calls = await setup(page)
  const places = page.getByRole('region', { name: 'Places to explore near Newark, NJ', exact: true }), days = page.getByRole('button', { name: 'Seven-day outlook', exact: true })
  await expect(days).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByText(/Calculated from hourly forecasts/)).toBeHidden()
  await days.focus(); await page.keyboard.press('Enter'); await expect(days).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByRole('region', { name: 'Seven-day outlook', exact: true }).getByRole('listitem')).toHaveCount(7)
  await page.keyboard.press('Enter'); await expect(days).toHaveAttribute('aria-expanded', 'false')
  await page.getByRole('link', { name: 'Things to do', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Places to explore near Newark, NJ', exact: true })).toBeFocused()
  await expect(places.getByRole('listitem')).toHaveCount(3)
  await expect(places.getByRole('listitem').first().getByRole('heading')).toHaveText('Fixture Museum')
  await expect(places.getByText(/Why this fits:.*75%/)).toBeVisible()
  await expect(places.getByText(/Plan with care:.*zoo visit.*75%/)).toBeVisible()
  const image = page.getByRole('img', { name: 'Fixture Museum', exact: true })
  await expect(image).toBeVisible(); await expect.poll(() => image.evaluate(element => (element as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  await expect(image).toHaveAttribute('referrerpolicy', 'no-referrer')
  await expect(page.getByRole('link', { name: 'CC BY-SA 4.0', exact: true })).toBeVisible()
  await places.getByRole('button', { name: /^Zoos/ }).click(); await expect(places.getByRole('listitem')).toHaveCount(1)
  await expect(places.getByRole('heading', { name: 'Fixture Zoo', exact: true })).toBeVisible()
  await expect(places.getByText('Zoo illustration', { exact: true })).toBeVisible()
  for (let index = 0; index < 2; index++) {
    await places.getByRole('button', { name: /^Attractions/ }).click()
    await expect(places.getByRole('listitem')).toHaveCount(3)
    await expect(places.getByRole('listitem').first().getByRole('heading')).toHaveText('Fixture Museum')
    await places.getByRole('button', { name: /^Museums/ }).click(); await expect(places.getByRole('listitem')).toHaveCount(1)
  }
  await places.getByRole('button', { name: /^Attractions/ }).click()
  await page.getByRole('button', { name: '°C', exact: true }).click()
  expect(calls).toEqual({ weather: 1, places: 1 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
  const weatherBox = await page.getByRole('region', { name: 'Weather in Newark, NJ', exact: true }).boundingBox()
  const placesBox = await places.boundingBox(), nearbyBox = await page.getByRole('complementary', { name: 'Nearby cities', exact: true }).boundingBox()
  expect(weatherBox!.y).toBeLessThan(placesBox!.y); expect(placesBox!.y).toBeLessThan(nearbyBox!.y)
  const audit = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze()
  await info.attach('consumer-planning-axe.json', { body: JSON.stringify(audit), contentType: 'application/json' })
  expect(audit.violations.map(rule => rule.id)).toEqual([])
  await info.attach('mobile-planning.png', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
})

test('a failed image becomes a labelled illustration while the venue and directions remain usable', async ({ page }) => {
  await setup(page, true)
  await page.getByRole('link', { name: 'Things to do', exact: true }).click()
  const museum = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Fixture Museum', exact: true }) })
  await expect(museum.getByText('Venue photo unavailable', { exact: true })).toBeVisible()
  await expect(museum.getByRole('img')).toHaveCount(0)
  await expect(museum.getByRole('link', { name: 'Get directions to Fixture Museum on Google Maps', exact: true })).toBeVisible()
})
