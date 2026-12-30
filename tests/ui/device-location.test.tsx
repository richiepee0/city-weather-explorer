import type { LocationResolveResponse } from '../../shared/contracts/location'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import { http, HttpResponse } from 'msw'
import App from '../../src/app/App'
import { createQueryClient } from '../../src/app/query-client'
import { resolvedFixture } from '../worker/weather-fixtures'
import { nearbyFixture } from '../worker/nearby-fixtures'
import { recommendationAttractions, recommendationWeather } from '../worker/recommendations-fixtures'
import { server } from '../mocks/server'

const clients: QueryClient[] = []
const originalGeo = Object.getOwnPropertyDescriptor(navigator, 'geolocation')
const originalSecure = Object.getOwnPropertyDescriptor(window, 'isSecureContext')
const point = { lat: 40.74, lon: -74.17 }
let get: ReturnType<typeof vi.fn>, watch: ReturnType<typeof vi.fn>, resolves: number, searches: number, weatherCalls: number, placeCalls: number
function deviceResult() {
  const data: LocationResolveResponse = resolvedFixture(); data.location.kind = 'device'; data.location.place.coordinates = { ...point }
  data.descriptor = 'fixture-device-origin'; return data
}
function position() {
  return { coords: { latitude: point.lat, longitude: point.lon, accuracy: 50 }, timestamp: Date.now() }
}
function renderApp() {
  const client = createQueryClient(); clients.push(client)
  return { client, ...render(<StrictMode><QueryClientProvider client={client}><App /></QueryClientProvider></StrictMode>) }
}
async function manualSelection() {
  await userEvent.type(screen.getByRole('textbox', { name: 'Find your city' }), 'Newark')
  await userEvent.click(screen.getByRole('button', { name: 'Search' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Newark, NJ →' }))
  await screen.findByRole('heading', { name: 'Weather in Newark, NJ' })
}
beforeEach(() => {
  resolves = 0; searches = 0; weatherCalls = 0; placeCalls = 0; get = vi.fn(); watch = vi.fn(); localStorage.clear(); sessionStorage.clear()
  Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true })
  Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition: get, watchPosition: watch } })
  server.use(http.post('*/api/locations/resolve', async ({ request }) => {
    resolves++; const body = await request.json() as { source: string; coordinates?: unknown }
    if (body.source === 'device') { expect(body).toEqual({ source: 'device', coordinates: point }); return HttpResponse.json(deviceResult()) }
    return HttpResponse.json(resolvedFixture())
  }), http.post('*/api/locations/search', () => {
    searches++; const data = resolvedFixture(); return HttpResponse.json({ options: [{ reference: 'option', origin: data.location }], meta: data.meta })
  }), http.post('*/api/weather', () => {
    weatherCalls++; const data = recommendationWeather(); data.hourly.forEach(hour => { hour.precipitationChance = 70 }); return HttpResponse.json(data)
  }), http.post('*/api/nearby-cities', () => HttpResponse.json({ ...nearbyFixture(), cities: [] })),
  http.post('*/api/attractions', () => { placeCalls++; return HttpResponse.json(recommendationAttractions()) }))
})
afterEach(() => {
  clients.splice(0).forEach(client => client.clear())
  if (originalGeo) Object.defineProperty(navigator, 'geolocation', originalGeo); else Reflect.deleteProperty(navigator, 'geolocation')
  if (originalSecure) Object.defineProperty(window, 'isSecureContext', originalSecure); else Reflect.deleteProperty(window, 'isSecureContext')
  vi.restoreAllMocks()
})
describe('visitor-triggered device location', () => {
  it('does not request location or provider data on mount, including StrictMode', async () => {
    renderApp(); await screen.findByText('Service available')
    expect(get).not.toHaveBeenCalled(); expect(watch).not.toHaveBeenCalled(); expect(resolves).toBe(0)
    expect(screen.getByRole('button', { name: 'Use my location' })).toHaveAccessibleDescription(/Geoapify receives it.*Open-Meteo/)
  })
  it('resolves once and opens discovery on demand with focus and no persistent coordinates', async () => {
    renderApp(); get.mockImplementation(success => success(position()))
    await userEvent.click(screen.getByRole('button', { name: 'Use my location' }))
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Weather in Newark, NJ' })).toHaveFocus())
    expect(await screen.findByText('Good weather fit · Possible indoor visit')).toBeInTheDocument()
    expect(screen.getByText(/Using your device location, which may be approximate/)).toBeInTheDocument()
    expect(get).toHaveBeenCalledTimes(1); expect(watch).not.toHaveBeenCalled()
    expect(resolves).toBe(1); expect(weatherCalls).toBe(1); expect(placeCalls).toBe(1)
    await userEvent.click(screen.getByRole('button', { name: '°C' }))
    await userEvent.click(screen.getByRole('button', { name: 'Nearby cities' }))
    expect(await screen.findByRole('heading', { name: 'Nearby cities' })).toBeInTheDocument()
    expect(resolves).toBe(1); expect(weatherCalls).toBe(1); expect(placeCalls).toBe(1)
    expect(Object.keys(localStorage)).toEqual(['cwe.units']); expect(sessionStorage.length).toBe(0); expect(window.location.search).toBe('')
    expect(document.body.textContent).not.toContain(String(point.lon))
  })
  it('focuses the committed weather heading without depending on an animation-frame callback', async () => {
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 0)
    renderApp(); get.mockImplementation(success => success(position()))
    await userEvent.click(screen.getByRole('button', { name: 'Use my location' }))
    const heading = await screen.findByRole('heading', { name: 'Weather in Newark, NJ' })
    await waitFor(() => expect(heading).toHaveFocus())
  })
  it.each([[1, /permission was denied or blocked/], [2, /could not determine/], [3, /timed out/]] as const)('keeps search available after browser error %i without provider traffic', async (code, text) => {
    renderApp(); get.mockImplementation((_success, failure) => failure({ code, message: 'private native error' }))
    await userEvent.click(screen.getByRole('button', { name: 'Use my location' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(text)
    expect(resolves).toBe(0); expect(screen.getByRole('button', { name: 'Search' })).toBeEnabled()
    await manualSelection(); expect(searches).toBe(1); expect(resolves).toBe(1)
  })
  it('can cancel a pending native request and ignores its late callback', async () => {
    renderApp(); await userEvent.click(screen.getByRole('button', { name: 'Use my location' }))
    expect(screen.getByRole('button', { name: 'Finding location…' })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: 'Cancel location request' }))
    expect(screen.getByText(/Location request cancelled/)).toBeInTheDocument()
    get.mock.calls[0][0](position())
    await waitFor(() => expect(screen.getByRole('button', { name: 'Use my location' })).toBeEnabled())
    expect(resolves).toBe(0); expect(screen.queryByRole('heading', { name: 'Weather in Newark, NJ' })).not.toBeInTheDocument()
  })
  it('typing a manual search supersedes GPS and prevents a late result from resolving', async () => {
    renderApp(); await userEvent.click(screen.getByRole('button', { name: 'Use my location' }))
    await manualSelection(); get.mock.calls[0][0](position())
    await waitFor(() => expect(resolves).toBe(1))
    expect(searches).toBe(1); expect(screen.queryByText(/Using your device location/)).not.toBeInTheDocument()
  })
  it('preserves an existing selected city and its weather when device permission is denied', async () => {
    renderApp(); await manualSelection(); await screen.findByRole('heading', { name: 'Current conditions' })
    get.mockImplementation((_success, failure) => failure({ code: 1 }))
    await userEvent.click(screen.getByRole('button', { name: 'Use my location' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/permission was denied/)
    expect(screen.getByRole('heading', { name: 'Weather in Newark, NJ' })).toBeInTheDocument()
    expect(resolves).toBe(1); expect(weatherCalls).toBe(1)
  })
  it('ignores an earlier native callback after a new explicit attempt succeeds', async () => {
    renderApp(); await userEvent.click(screen.getByRole('button', { name: 'Use my location' }))
    await userEvent.click(screen.getByRole('button', { name: 'Cancel location request' }))
    await userEvent.click(screen.getByRole('button', { name: 'Use my location' }))
    get.mock.calls[1][0](position()); await screen.findByRole('heading', { name: 'Current conditions' })
    get.mock.calls[0][0]({ coords: { latitude: 1, longitude: 2, accuracy: 50 }, timestamp: Date.now() })
    expect(resolves).toBe(1); expect(get).toHaveBeenCalledTimes(2)
  })
  it('aborts an in-flight device resolve when manual search takes over', async () => {
    let finish: () => void = () => {}, aborted = false, started = false
    server.use(http.post('*/api/locations/resolve', async ({ request }) => {
      const body = await request.json() as { source: string }
      if (body.source !== 'device') return HttpResponse.json(resolvedFixture())
      started = true; request.signal.addEventListener('abort', () => { aborted = true })
      await new Promise<void>(resolve => { finish = resolve }); return HttpResponse.json(deviceResult())
    }))
    renderApp(); get.mockImplementation(success => success(position()))
    await userEvent.click(screen.getByRole('button', { name: 'Use my location' }))
    await waitFor(() => expect(started).toBe(true))
    await manualSelection(); finish()
    await waitFor(() => expect(aborted).toBe(true))
    expect(screen.queryByText(/Using your device location/)).not.toBeInTheDocument()
  })
  it('does not use or resolve native results after unmount', async () => {
    const { unmount } = renderApp(); await userEvent.click(screen.getByRole('button', { name: 'Use my location' }))
    unmount(); get.mock.calls[0][0](position()); await Promise.resolve(); expect(resolves).toBe(0)
  })
  it('respects server cooldowns without automatically prompting or retrying', async () => {
    server.use(http.post('*/api/locations/resolve', () => HttpResponse.json({ error: { code: 'RATE_LIMITED', retryAfterSeconds: 120 } }, { status: 429 })))
    renderApp(); get.mockImplementation(success => success(position()))
    await userEvent.click(screen.getByRole('button', { name: 'Use my location' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/temporarily limited/)
    expect(screen.getByRole('button', { name: 'Location temporarily limited' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Search' })).toBeEnabled(); expect(get).toHaveBeenCalledTimes(1)
  })
  it('removes the old device query data when switching back to a city search', async () => {
    const { client } = renderApp(); get.mockImplementation(success => success(position()))
    await userEvent.click(screen.getByRole('button', { name: 'Use my location' }))
    await screen.findByRole('heading', { name: 'Current conditions' })
    await screen.findByText('Good weather fit · Possible indoor visit'); await manualSelection()
    await waitFor(() => expect(client.getQueryCache().getAll().some(query => String(query.queryKey[1]).startsWith('device:'))).toBe(false))
    expect(screen.queryByText(/Using your device location/)).not.toBeInTheDocument()
  })
})
