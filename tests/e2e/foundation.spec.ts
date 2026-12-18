import { expect, test } from '@playwright/test'

test('React reaches the real local Worker and API errors remain JSON', async ({ page, request }) => {
  await page.goto('/')
  await expect(page).toHaveTitle('City Weather Explorer')
  await expect(page.getByText('Service available', { exact: true })).toBeVisible()
  const health = await request.get('/api/health')
  expect(health.status()).toBe(200)
  expect(await health.json()).toEqual({ status: 'ok', service: 'city-weather-explorer' })
  const unknown = await request.get('/api/not-a-route')
  expect(unknown.status()).toBe(404)
  expect(unknown.headers()['content-type']).toContain('application/json')
})

test('the shell fits a 320px screen and the skip link is keyboard accessible', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 })
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.keyboard.press('Tab')
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/#main$/)
  await expect(page.getByRole('main')).toBeFocused()
})
