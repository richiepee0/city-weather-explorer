import { expect, test } from '@playwright/test'

test('location routes validate input and keep real provider calls disabled in the default runtime', async ({ request }) => {
  const invalid = await request.post('/api/locations/search', { data: { type: 'zip', query: 7102 } })
  expect(invalid.status()).toBe(400)
  expect(await invalid.json()).toMatchObject({ error: { code: 'INVALID_INPUT' } })
  const disabled = await request.post('/api/locations/search', { data: { type: 'city', query: 'Newark' } })
  expect(disabled.status()).toBe(503)
  expect(await disabled.json()).toMatchObject({ error: { code: 'SERVICE_UNAVAILABLE' } })
  expect(disabled.headers()['cache-control']).toBe('no-store')
})
