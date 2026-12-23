import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StrictMode } from 'react'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import { http, HttpResponse } from 'msw'
import { WeatherPanel } from '../../src/features/weather/WeatherPanel'
import { weatherIdentity } from '../../src/features/weather/api'
import { createQueryClient } from '../../src/app/query-client'
import { resolvedFixture, weatherFixture } from '../worker/weather-fixtures'
import { server } from '../mocks/server'
const clients: QueryClient[] = []
function setup(selection = resolvedFixture()) {
  const client = createQueryClient(); clients.push(client)
  const view = (value: typeof selection) => <QueryClientProvider client={client}><WeatherPanel key={weatherIdentity(value)} selection={value} /></QueryClientProvider>
  return { ...render(view(selection)), view, client }
}
beforeEach(() => localStorage.clear())
afterEach(() => { clients.splice(0).forEach(client => client.clear()); vi.restoreAllMocks(); vi.unstubAllGlobals() })
describe('weather interface', () => {
  it('does not dispatch an obsolete request during a StrictMode development remount', async () => {
    const client = createQueryClient(); clients.push(client)
    const fetcher = vi.fn().mockImplementation(() => Promise.resolve(Response.json(weatherFixture())))
    vi.stubGlobal('fetch', fetcher)
    render(<StrictMode><QueryClientProvider client={client}><WeatherPanel selection={resolvedFixture()} /></QueryClientProvider></StrictMode>)
    expect(await screen.findByText('11 mph')).toBeInTheDocument()
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it('renders current measurements, 24 hourly slots, seven local days, timestamps and attribution', async () => {
    server.use(http.post('*/api/weather', () => HttpResponse.json(weatherFixture())))
    setup()
    expect(await screen.findByText('11 mph')).toBeInTheDocument()
    expect(screen.getAllByText('50°F').length).toBeGreaterThan(0)
    expect(screen.getByText('65%')).toBeInTheDocument()
    expect(screen.getByText(/Modelled conditions at/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open-Meteo' })).toBeInTheDocument()
    const hourly = screen.getByRole('heading', { name: 'Next 24 hours' }).closest('section')!
    const toggle = screen.getByRole('button', { name: 'Seven-day outlook' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText(/Calculated from hourly forecasts/)).not.toBeVisible()
    await userEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    const daily = screen.getByRole('heading', { name: 'Seven-day outlook' }).closest('section')!
    expect(within(hourly).getAllByRole('listitem')).toHaveLength(24)
    expect(within(daily).getAllByRole('listitem')).toHaveLength(7)
  })
  it('converts all temperatures and wind locally without a provider refetch or location storage', async () => {
    let calls = 0
    server.use(http.post('*/api/weather', () => { calls++; return HttpResponse.json(weatherFixture()) }))
    setup()
    await screen.findByText('11 mph')
    await userEvent.click(screen.getByRole('button', { name: '°C' }))
    expect(screen.getByText('18 km/h')).toBeInTheDocument()
    expect(screen.getAllByText('10°C').length).toBeGreaterThan(0)
    expect(calls).toBe(1)
    expect(localStorage.length).toBe(1)
    expect(localStorage.getItem('cwe.units')).toBe('metric')
  })
  it('keeps unit controls usable when browser preference storage fails', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('Unavailable') })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Unavailable') })
    server.use(http.post('*/api/weather', () => HttpResponse.json(weatherFixture())))
    setup(); await screen.findByText('11 mph')
    await userEvent.click(screen.getByRole('button', { name: '°C' }))
    expect(screen.getByText('18 km/h')).toBeInTheDocument()
  })
  it('offers manual recovery after initial failure', async () => {
    let calls = 0
    server.use(http.post('*/api/weather', () => ++calls === 1 ? HttpResponse.json({ error: { message: 'Weather service unavailable.', code: 'PROVIDER_UNAVAILABLE' } }, { status: 502 }) : HttpResponse.json(weatherFixture())))
    setup()
    expect(await screen.findByRole('alert')).toHaveTextContent('Weather service unavailable.')
    expect(calls).toBe(1)
    await userEvent.click(screen.getByRole('button', { name: 'Retry weather' }))
    expect(await screen.findByText('11 mph')).toBeInTheDocument()
    expect(calls).toBe(2)
  })
  it('retains honestly labelled same-location data after a refresh failure', async () => {
    let calls = 0
    server.use(http.post('*/api/weather', () => ++calls === 1 ? HttpResponse.json(weatherFixture())
      : HttpResponse.json({ error: { message: 'Temporarily unavailable.', code: 'PROVIDER_UNAVAILABLE' } }, { status: 502 })))
    setup(); await screen.findByText('11 mph')
    await userEvent.click(screen.getByRole('button', { name: 'Refresh weather' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Showing previously retrieved weather')
    expect(screen.getByText('11 mph')).toBeInTheDocument()
    expect(calls).toBe(2)
  })
  it('shows missing values and partial sections without inventing zero measurements', async () => {
    const data = weatherFixture(); data.current!.temperatureC = null; data.current!.humidity = null
    data.hourly = []; data.unavailable = ['forecast']; data.partial = true
    server.use(http.post('*/api/weather', () => HttpResponse.json(data)))
    setup()
    expect(await screen.findByText(/Some weather information is unavailable/)).toBeInTheDocument()
    expect(screen.getByText('Hourly forecast unavailable.')).toBeInTheDocument()
    expect(screen.getAllByText('Unavailable').length).toBeGreaterThan(1)
    expect(screen.queryByText('0°F')).not.toBeInTheDocument()
  })
  it('never presents a late old-city response under the newly selected city', async () => {
    let finish!: () => void
    let oldSignal: AbortSignal | undefined
    const old = resolvedFixture()
    const next = { ...resolvedFixture('Jersey City, NJ'), descriptor: 'jersey-origin', location: { ...old.location,
      place: { ...old.location.place, id: 'fixture-jersey', label: 'Jersey City, NJ', coordinates: { lat: 40.7178, lon: -74.0431 } } } }
    server.use(http.post('*/api/weather', async ({ request }) => {
      const body = await request.json() as { descriptor: string }
      if (body.descriptor === old.descriptor) { oldSignal = request.signal; await new Promise<void>(resolve => { finish = resolve }); return HttpResponse.json(weatherFixture()) }
      const data = weatherFixture(); data.current!.temperatureC = 20
      return HttpResponse.json(data)
    }))
    const { rerender, view } = setup(old)
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
    rerender(view(next))
    expect(await screen.findByText('68°F')).toBeInTheDocument()
    expect(oldSignal?.aborted).toBe(true)
    finish()
    expect(screen.getByRole('heading', { name: 'Weather in Jersey City, NJ' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Weather in Newark, NJ' })).not.toBeInTheDocument()
  })
})
