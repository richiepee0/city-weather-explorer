import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page, type TestInfo } from '@playwright/test'
import type { LocationResolveResponse } from '../../shared/contracts/location'
import { recommendationAttractions, recommendationWeather } from '../worker/recommendations-fixtures'
import { attractionFixture } from '../worker/attractions-fixtures'
import { nearbyFixture } from '../worker/nearby-fixtures'
import { resolvedFixture } from '../worker/weather-fixtures'

async function scan(page: Page, info: TestInfo, state: string) {
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze()
  await info.attach(`${state}-axe.json`, { body: JSON.stringify(result), contentType: 'application/json' })
  expect(result.violations.map(rule => ({ id: rule.id, impact: rule.impact, targets: rule.nodes.map(node => node.target) }))).toEqual([])
}
async function fixture(page: Page) {
  const state = { weatherFailure: false, placesFailure: false, searches: 0, resolves: 0, weather: 0, places: 0 }
  let kind: 'city' | 'zip' = 'city'
  const selection = (): LocationResolveResponse => {
    const data: LocationResolveResponse = resolvedFixture(); data.location.kind = kind
    if (kind === 'zip') { data.location.place.label = 'Newark, NJ 07102'; data.location.place.postcode = '07102' }
    return data
  }
  await page.route('**/api/locations/search', route => {
    state.searches++; const body = route.request().postDataJSON() as { type: 'city' | 'zip'; query: string }; kind = body.type
    if (body.type === 'zip') expect(body.query).toBe('07102')
    const data = selection()
    return route.fulfill({ json: { options: [{ reference: 'fixture-option', origin: data.location }], meta: data.meta } })
  })
  await page.route('**/api/locations/resolve', route => { state.resolves++; return route.fulfill({ json: selection() }) })
  await page.route('**/api/weather', route => {
    state.weather++; const data = recommendationWeather(), body = route.request().postDataJSON() as { scope: 'full' | 'current' }
    if (state.weatherFailure && body.scope === 'full') return route.fulfill({ status: 502, json: { error: { code: 'PROVIDER_UNAVAILABLE', message: 'Fixture forecast unavailable.' } } })
    data.scope = body.scope; if (body.scope === 'current') data.hourly = []
    return route.fulfill({ json: data })
  })
  await page.route('**/api/nearby-cities', route => {
    const body = route.request().postDataJSON() as { descriptor: string }
    return route.fulfill({ json: { ...nearbyFixture(), cities: body.descriptor === 'fixture-origin-descriptor' ? nearbyFixture().cities : [] } })
  })
  await page.route('**/api/attractions', route => {
    state.places++
    if (state.placesFailure) return route.fulfill({ status: 502, json: { error: { code: 'PROVIDER_UNAVAILABLE', message: 'Fixture places unavailable.' } } })
    const data = recommendationAttractions()
    data.places.push(...Array.from({ length: 16 }, (_, i) => attractionFixture(`extra-${i}`, { name: `Fixture destination ${i + 1}`, categories: ['landmarks'], sourceCategories: ['tourism.sights'], distanceMeters: 3000 + i * 100 })))
    return route.fulfill({ json: data })
  })
  return state
}
async function choose(page: Page, zip = false) {
  await page.getByRole('textbox', { name: 'Find your city' }).fill(zip ? '07102' : 'Newark')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByRole('button', { name: zip ? 'Newark, NJ 07102 →' : 'Newark, NJ →', exact: true }).click()
  await expect(page.getByRole('heading', { name: zip ? 'Weather in Newark, NJ 07102' : 'Weather in Newark, NJ', exact: true })).toBeFocused()
  await page.getByRole('button', { name: 'Nearby cities', exact: true }).click()
  // Waiting for the last currently matching refresh button can finish early
  // while the other card still says Updating. Wait for both named cards.
  for (const city of ['Harrison, NJ', 'Kearny, NJ']) {
    await expect(page.getByRole('button', { name: `Refresh card for ${city}`, exact: true })).toBeEnabled()
  }
  await page.getByRole('button', { name: 'Things to do', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Fixture Museum', exact: true })).toBeVisible()
}
async function fits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true)
  const sizes = await page.getByRole('button').evaluateAll(buttons => buttons.filter(button => button.getBoundingClientRect().width > 0).map(button => {
    const rect = button.getBoundingClientRect(); return { text: button.textContent, width: rect.width, height: rect.height }
  }))
  expect(sizes.filter(rect => rect.width < 44 || rect.height < 44)).toEqual([])
}

test('home and loaded dashboard have no automatically detected WCAG A/AA or best-practice violations', async ({ page }, info) => {
  await fixture(page); await page.goto('/'); await expect(page.getByText('Service available', { exact: true })).toBeVisible()
  await scan(page, info, 'home'); await choose(page); await scan(page, info, 'things-to-do')
  await page.getByRole('button', { name: 'Nearby cities', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Refresh card for Harrison, NJ', exact: true })).toBeEnabled()
  await scan(page, info, 'nearby-cities')
  await info.attach('dashboard-accessibility-tree.yml', { body: await page.getByRole('main').ariaSnapshot(), contentType: 'text/yaml' })
})

for (const width of [320, 768, 1280]) test(`full attraction journey reflows and keeps touch controls usable at ${width}px`, async ({ page }, info) => {
  const state = await fixture(page); await page.setViewportSize({ width, height: 900 }); await page.goto('/'); await choose(page)
  await fits(page)
  const places = page.getByRole('region', { name: 'Places to explore near Newark, NJ', exact: true })
  expect(state.weather).toBe(3) // selected city plus both nearby cards have settled
  const before = { weather: state.weather, places: state.places }
  await places.getByRole('button', { name: /^Museums/ }).click()
  await expect(places.getByRole('listitem')).toHaveCount(2)
  await places.getByRole('button', { name: /^Attractions/ }).click()
  for (const count of [12, 18, 20]) {
    await places.getByRole('button', { name: /^Show more places/ }).click()
    await expect(places.getByRole('listitem')).toHaveCount(count)
  }
  await places.getByRole('button', { name: 'Nearest first', exact: true }).click()
  await page.getByRole('button', { name: '°C', exact: true }).click()
  await expect(places.getByText('0.5 km straight-line', { exact: true })).toBeVisible()
  expect({ weather: state.weather, places: state.places }).toEqual(before)
  await fits(page); await scan(page, info, `layout-${width}`)
  await info.attach(`layout-${width}.png`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
})

test('keyboard search, forecast scrolling and nearby switching retain context and visible focus', async ({ page }) => {
  await fixture(page); await page.setViewportSize({ width: 320, height: 900 }); await page.goto('/')
  await page.keyboard.press('Tab'); await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused()
  await page.keyboard.press('Enter'); await expect(page.getByRole('main')).toBeFocused()
  await page.keyboard.press('Tab'); await expect(page.getByRole('textbox', { name: 'Find your city' })).toBeFocused()
  await page.keyboard.type('Newark'); await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'Choose a location' })).toBeFocused()
  await page.keyboard.press('Tab'); await expect(page.getByRole('button', { name: 'Newark, NJ →', exact: true })).toBeFocused()
  await page.keyboard.press('Enter'); await expect(page.getByRole('heading', { name: 'Weather in Newark, NJ' })).toBeFocused()
  await page.keyboard.press('Tab'); await expect(page.getByRole('button', { name: '°F', exact: true })).toBeFocused()
  await page.keyboard.press('Tab'); await expect(page.getByRole('button', { name: '°C', exact: true })).toBeFocused()
  const ring = await page.getByRole('button', { name: '°C', exact: true }).evaluate(button => {
    const style = getComputedStyle(button), parent = getComputedStyle(button.parentElement!)
    return { outline: style.outlineStyle, width: style.outlineWidth, overflow: parent.overflow }
  })
  expect(ring.outline).not.toBe('none'); expect(parseFloat(ring.width)).toBeGreaterThanOrEqual(3); expect(ring.overflow).toBe('visible')
  await page.keyboard.press('Enter'); await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: 'Refresh weather' })).toBeFocused()
  await page.keyboard.press('Tab'); const hours = page.getByRole('group', { name: 'Hourly forecast', exact: true })
  await expect(hours).toBeFocused(); await expect(hours).toHaveAccessibleDescription(/left and right arrow keys/)
  await page.keyboard.press('ArrowRight'); await expect.poll(() => hours.evaluate(element => element.scrollLeft)).toBeGreaterThan(0)
  await page.getByRole('button', { name: 'Nearby cities', exact: true }).focus(); await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'Refresh card for Harrison, NJ', exact: true })).toBeEnabled()
  await expect(page.getByRole('button', { name: 'Refresh card for Kearny, NJ', exact: true })).toBeEnabled()
  await page.getByRole('button', { name: 'Explore Harrison', exact: true }).focus(); await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'Weather in Harrison, NJ' })).toBeFocused()
})

test('200-percent text and WCAG text spacing preserve the narrow-screen controls and content', async ({ page }, info) => {
  await fixture(page); await page.setViewportSize({ width: 320, height: 900 }); await page.goto('/')
  await page.addStyleTag({ content: 'html { font-size: 200% !important; } * { line-height: 1.5 !important; letter-spacing: .12em !important; word-spacing: .16em !important; } p { margin-bottom: 2em !important; }' })
  await fits(page); await scan(page, info, 'enlarged-home')
  await page.getByRole('heading', { level: 1 }).evaluate(element => element.scrollIntoView({ block: 'start', behavior: 'instant' }))
  await info.attach('enlarged-home.png', { body: await page.screenshot(), contentType: 'image/png' })
  await choose(page); await fits(page)
  await expect(page.getByRole('button', { name: 'Use my location', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Seven-day outlook' })).toBeVisible()
  // Reflow must leave readable columns, not merely wrap every word into a
  // single-character strip that happens to avoid horizontal overflow.
  const terms = await page.getByRole('term').evaluateAll(elements => elements.map(element => element.getBoundingClientRect().width))
  expect(terms.every(width => width >= 140)).toBe(true)
  await scan(page, info, 'enlarged-dashboard')
  // Full-page WebKit captures exceed its 32767 physical-pixel image limit at
  // this text size/DPR. Keep all layout assertions and capture each section.
  await page.getByRole('button', { name: 'Seven-day outlook', exact: true }).click()
  for (const [name, locator] of [
    ['search', page.getByRole('textbox', { name: 'Find your city' })],
    ['weather', page.getByRole('heading', { name: 'Weather in Newark, NJ', exact: true })],
    ['hours', page.getByRole('heading', { name: 'Next 24 hours', exact: true })],
    ['days', page.getByRole('heading', { name: 'Seven-day outlook', exact: true })],
    ['nearby', page.getByRole('heading', { name: 'Nearby cities', exact: true })],
    ['attractions', page.getByRole('heading', { name: 'Places to explore near Newark, NJ', exact: true })],
    ['place-card', page.getByRole('heading', { name: 'Fixture Museum', exact: true })],
  ] as const) {
    if (name === 'nearby') {
      await page.getByRole('button', { name: 'Nearby cities', exact: true }).click()
      await expect(locator).toBeVisible()
    } else if (name === 'attractions') {
      await page.getByRole('button', { name: 'Things to do', exact: true }).click()
      await expect(locator).toBeVisible()
    }
    await locator.evaluate(element => element.scrollIntoView({ block: 'start', behavior: 'instant' }))
    await info.attach(`enlarged-${name}.png`, { body: await page.screenshot(), contentType: 'image/png' })
  }
})

test('ZIP entry preserves leading zeros and identifies representative-point distances', async ({ page }, info) => {
  await fixture(page); await page.goto('/'); await choose(page, true)
  await expect(page.getByText("Distances start at the ZIP area's representative point.", { exact: true })).toHaveCount(1)
  await scan(page, info, 'zip-origin')
  await page.getByRole('button', { name: 'Nearby cities', exact: true }).click()
  await expect(page.getByText("Distances start at the ZIP area's representative point.", { exact: true })).toHaveCount(1)
  await scan(page, info, 'zip-origin-nearby')
})

test('validation is linked to the input and recovery statuses remain available to assistive technology', async ({ page }, info) => {
  await fixture(page); await page.goto('/'); const input = page.getByRole('textbox', { name: 'Find your city' })
  await input.fill('071'); await page.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(input).toBeFocused(); await expect(input).toHaveAttribute('aria-invalid', 'true')
  await expect(input).toHaveAccessibleDescription(/five-digit US ZIP code/)
  await scan(page, info, 'validation-error')
  await input.fill('Newark'); await expect(input).not.toHaveAttribute('aria-invalid')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Choose a location' })).toBeFocused()
  await expect(page.getByRole('heading', { name: 'Choose a location' })).toHaveAccessibleDescription('Found 1 matching location.')
  await scan(page, info, 'search-results')
})

test('failed weather and attraction refreshes retain labelled data and leave controls usable', async ({ page }, info) => {
  const state = await fixture(page); await page.goto('/'); await choose(page)
  state.weatherFailure = true; state.placesFailure = true
  await page.getByRole('button', { name: 'Refresh weather', exact: true }).click()
  await page.getByRole('button', { name: 'Refresh places', exact: true }).click()
  await expect(page.getByRole('alert')).toHaveCount(2)
  await expect(page.getByText(/Showing previously retrieved weather/)).toBeVisible()
  await expect(page.getByText(/showing previously retrieved places/)).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Fixture Museum', exact: true })).toBeVisible()
  await expect(page.getByText(/paused until weather is refreshed/)).toBeVisible()
  await scan(page, info, 'refresh-failures')
  state.weatherFailure = false; state.placesFailure = false
  await page.getByRole('button', { name: 'Refresh weather', exact: true }).click()
  await page.getByRole('button', { name: 'Refresh places', exact: true }).click()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('device timeout announces a usable manual-search recovery without marking the city input invalid', async ({ page }, info) => {
  const state = await fixture(page)
  await page.addInitScript(() => Object.defineProperty(navigator, 'geolocation', { configurable: true, value: {
    getCurrentPosition: (_success: PositionCallback, failure: PositionErrorCallback) => failure({ code: 3 } as GeolocationPositionError),
  } }))
  await page.goto('/'); await page.getByRole('button', { name: 'Use my location', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('timed out')
  await expect(page.getByRole('textbox', { name: 'Find your city' })).toBeFocused()
  await expect(page.getByRole('textbox', { name: 'Find your city' })).not.toHaveAttribute('aria-invalid')
  expect(state.resolves).toBe(0); await scan(page, info, 'device-timeout')
})

test('pending device acquisition is cancellable and cancellation returns keyboard focus to manual search', async ({ page }, info) => {
  const state = await fixture(page)
  await page.addInitScript(() => Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition: () => {} } }))
  await page.goto('/'); await page.getByRole('button', { name: 'Use my location', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Cancel location request', exact: true })).toBeVisible()
  await scan(page, info, 'device-pending')
  await page.getByRole('button', { name: 'Cancel location request', exact: true }).click()
  await expect(page.getByRole('textbox', { name: 'Find your city' })).toBeFocused()
  await expect(page.getByText(/Location request cancelled/)).toBeVisible(); expect(state.resolves).toBe(0)
})

test('the input boundary and focus ring remain distinguishable against their background', async ({ page }) => {
  await page.goto('/'); const input = page.getByRole('textbox', { name: 'Find your city' }); await input.focus()
  const contrast = await input.evaluate(element => {
    const luminance = (color: string) => {
      const channels = color.match(/[\d.]+/g)!.slice(0, 3).map(value => Number(value) / 255).map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
      return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722
    }
    const style = getComputedStyle(element), background = luminance(style.backgroundColor)
    const ratio = (color: string) => { const value = luminance(color); return (Math.max(value, background) + .05) / (Math.min(value, background) + .05) }
    return { border: ratio(style.borderTopColor), focus: ratio(style.outlineColor) }
  })
  expect(contrast.border).toBeGreaterThanOrEqual(3); expect(contrast.focus).toBeGreaterThanOrEqual(3)
})

test('reduced-motion preference keeps page navigation from forcing smooth scrolling', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' }); await page.goto('/')
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior)).toBe('auto')
})
