import { afterEach, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import { http, HttpResponse } from 'msw'
import { LocationDashboard } from '../../src/features/weather/LocationDashboard'
import { createQueryClient } from '../../src/app/query-client'
import { resolvedFixture, weatherFixture } from '../worker/weather-fixtures'
import { attractionsFixture } from '../worker/attractions-fixtures'
import { nearbyFixture } from '../worker/nearby-fixtures'
import { server } from '../mocks/server'

const clients: QueryClient[] = []
function setup() {
  const client = createQueryClient(); clients.push(client)
  return render(<QueryClientProvider client={client}><LocationDashboard selection={resolvedFixture()} onSelect={vi.fn()} /></QueryClientProvider>)
}
afterEach(() => clients.splice(0).forEach(client => client.clear()))

it('loads weather and things to do automatically, opens nearby cities on demand and reuses loaded results', async () => {
  const calls = { weather: 0, places: 0, nearby: 0 }
  server.use(http.post('*/api/weather', () => { calls.weather++; return HttpResponse.json(weatherFixture(Date.now())) }),
    http.post('*/api/attractions', () => { calls.places++; return HttpResponse.json(attractionsFixture()) }),
    http.post('*/api/nearby-cities', () => { calls.nearby++; return HttpResponse.json({ ...nearbyFixture(), cities: [] }) }))
  setup(); await screen.findByText('11 mph'); await screen.findByRole('heading', { name: 'Fixture Museum' })
  expect(calls).toEqual({ weather: 1, places: 1, nearby: 0 })
  expect(screen.getByRole('button', { name: 'Things to do' })).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getByRole('button', { name: 'Nearby cities' })).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByRole('complementary')).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Nearby cities' }))
  await screen.findByText(/No verified nearby cities/)
  expect(calls).toEqual({ weather: 1, places: 1, nearby: 1 })
  await userEvent.click(screen.getByRole('button', { name: 'Things to do' }))
  await screen.findByRole('heading', { name: 'Fixture Museum' })
  expect(screen.queryByRole('complementary')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Nearby cities' })).toHaveAttribute('aria-expanded', 'false')
  await userEvent.click(screen.getByRole('button', { name: 'Weather' }))
  expect(screen.getByRole('heading', { name: 'Weather in Newark, NJ' })).toHaveFocus()
  expect(screen.queryByRole('heading', { name: 'Fixture Museum' })).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Things to do' }))
  await screen.findByRole('heading', { name: 'Fixture Museum' })
  expect(calls).toEqual({ weather: 1, places: 1, nearby: 1 })
})

it('aborts an unfinished nearby request when closed and does not dispatch a background retry', async () => {
  let finish!: () => void, signal: AbortSignal | undefined, calls = 0
  server.use(http.post('*/api/weather', () => HttpResponse.json(weatherFixture(Date.now()))),
    http.post('*/api/attractions', () => HttpResponse.json(attractionsFixture())),
    http.post('*/api/nearby-cities', async ({ request }) => {
      calls++; signal = request.signal; await new Promise<void>(resolve => { finish = resolve })
      return HttpResponse.json(nearbyFixture())
    }))
  setup(); await screen.findByText('11 mph'); await screen.findByRole('heading', { name: 'Fixture Museum' })
  await userEvent.click(screen.getByRole('button', { name: 'Nearby cities' }))
  await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
  await userEvent.click(screen.getByRole('button', { name: 'Nearby cities' }))
  expect(signal?.aborted).toBe(true); finish()
  expect(screen.queryByRole('complementary')).not.toBeInTheDocument()
  expect(calls).toBe(1)
})

it('waits for an unfinished place search before dispatching an explicitly opened nearby search', async () => {
  let finish!: () => void, nearbyCalls = 0
  server.use(http.post('*/api/weather', () => HttpResponse.json(weatherFixture(Date.now()))),
    http.post('*/api/attractions', async () => {
      await new Promise<void>(resolve => { finish = resolve })
      return HttpResponse.json(attractionsFixture())
    }), http.post('*/api/nearby-cities', () => { nearbyCalls++; return HttpResponse.json({ ...nearbyFixture(), cities: [] }) }))
  setup(); await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
  await userEvent.click(screen.getByRole('button', { name: 'Nearby cities' }))
  expect(screen.getByText(/will load when your place search finishes/)).toBeInTheDocument()
  expect(nearbyCalls).toBe(0)
  finish(); await screen.findByText(/No verified nearby cities/)
  expect(nearbyCalls).toBe(1)
})

it.each(['Things to do', 'Nearby cities'])('preserves a server cooldown when %s is closed and reopened', async section => {
  let calls = 0
  const limited = () => { calls++; return HttpResponse.json({ error: { code: 'RATE_LIMITED', message: 'Please wait.', retryAfterSeconds: 60 } }, { status: 429 }) }
  server.use(http.post('*/api/weather', () => HttpResponse.json(weatherFixture(Date.now()))),
    http.post('*/api/attractions', () => section === 'Things to do' ? limited() : HttpResponse.json(attractionsFixture())),
    http.post('*/api/nearby-cities', limited))
  setup(); await screen.findByText('11 mph')
  if (section === 'Nearby cities') await userEvent.click(screen.getByRole('button', { name: section }))
  await screen.findByRole('alert')
  const refresh = section === 'Things to do' ? 'Refresh places' : 'Refresh cities'
  expect(screen.getByRole('button', { name: refresh })).toBeDisabled()
  await userEvent.click(screen.getByRole('button', { name: 'Weather' }))
  await userEvent.click(screen.getByRole('button', { name: section }))
  await screen.findByRole('alert')
  expect(screen.getByRole('button', { name: refresh })).toBeDisabled()
  expect(calls).toBe(1)
})
