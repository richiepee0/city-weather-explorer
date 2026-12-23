import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import { http, HttpResponse } from 'msw'
import { AttractionsPanel } from '../../src/features/attractions/AttractionsPanel'
import { LocationDashboard } from '../../src/features/weather/LocationDashboard'
import { createQueryClient } from '../../src/app/query-client'
import { attractionsFixture, attractionFixture } from '../worker/attractions-fixtures'
import { nearbyFixture } from '../worker/nearby-fixtures'
import { resolvedFixture, weatherFixture } from '../worker/weather-fixtures'
import { server } from '../mocks/server'

const clients: QueryClient[] = []
function setup() {
  const client = createQueryClient(); clients.push(client)
  const selection = resolvedFixture()
  const view = (units: 'imperial' | 'metric') => <QueryClientProvider client={client}><AttractionsPanel selection={selection} units={units} /></QueryClientProvider>
  return { ...render(view('imperial')), view }
}
beforeEach(() => localStorage.clear())
afterEach(() => { clients.splice(0).forEach(client => client.clear()); vi.restoreAllMocks() })
describe('named attraction browsing', () => {
  it('filters multi-category records locally, converts distances and provides destination-only external links', async () => {
    let calls = 0
    server.use(http.post('*/api/attractions', () => { calls++; return HttpResponse.json(attractionsFixture()) }))
    const { rerender, view } = setup()
    expect(await screen.findByRole('heading', { name: 'Fixture Museum' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Fixture Park' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Fixture Memorial' })).toBeInTheDocument()
    expect(screen.getByText('1.0 mi straight-line')).toBeInTheDocument()
    expect(screen.getByText('Address unavailable.')).toBeInTheDocument()
    const map = screen.getByRole('link', { name: 'View map for Fixture Museum on Google Maps' })
    expect(new URL(map.getAttribute('href')!).searchParams.get('query')).toBe('40.74,-74.17')
    expect(map).toHaveAttribute('rel', 'noopener noreferrer')
    await userEvent.click(screen.getByRole('button', { name: /^Parks/ }))
    expect(screen.queryByRole('heading', { name: 'Fixture Museum' })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Fixture Memorial' })).toBeInTheDocument()
    rerender(view('metric')); expect(screen.getByText('3.2 km straight-line')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /^Landmarks/ }))
    expect(screen.queryByRole('heading', { name: 'Fixture Park' })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Fixture Memorial' })).toBeInTheDocument()
    expect(calls).toBe(1); expect(localStorage.length).toBe(0)
    expect(screen.queryByText(/open now|admission price|star rating/i)).not.toBeInTheDocument()
  })
  it('distinguishes an unavailable category from a successful empty category', async () => {
    const data = attractionsFixture(); data.places = data.places.slice(0, 1); data.meta.partial = true; data.meta.unavailable = ['parks']
    server.use(http.post('*/api/attractions', () => HttpResponse.json(data)))
    setup(); await screen.findByRole('heading', { name: 'Fixture Museum' })
    await userEvent.click(screen.getByRole('button', { name: /^Parks/ }))
    expect(screen.getByText('Parks could not be loaded. Refresh places to try again.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /^Landmarks/ }))
    expect(screen.getByText('No landmarks were returned in the available results.')).toBeInTheDocument()
  })
  it('retains the original list and retrieval metadata after a failed manual refresh', async () => {
    let calls = 0
    const data = attractionsFixture()
    server.use(http.post('*/api/attractions', () => ++calls === 1 ? HttpResponse.json(data) : HttpResponse.json({ error: { code: 'PROVIDER_UNAVAILABLE', message: 'Fixture unavailable.' } }, { status: 502 })))
    setup(); await screen.findByRole('heading', { name: 'Fixture Museum' })
    await userEvent.click(screen.getByRole('button', { name: 'Refresh places' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('showing previously retrieved places')
    expect(screen.getByRole('heading', { name: 'Fixture Museum' })).toBeInTheDocument()
    expect(document.querySelector(`time[datetime="${data.meta.retrievedAt}"]`)).toBeInTheDocument(); expect(calls).toBe(2)
  })
  it('provides explicit recovery after a total failure without an automatic retry loop', async () => {
    let calls = 0
    server.use(http.post('*/api/attractions', () => ++calls === 1 ? HttpResponse.json({ error: { code: 'PROVIDER_UNAVAILABLE', message: 'Fixture unavailable.' } }, { status: 502 }) : HttpResponse.json({ ...attractionsFixture(), places: [] })))
    setup(); expect(await screen.findByRole('alert')).toHaveTextContent('Fixture unavailable.')
    expect(calls).toBe(1); expect(screen.queryByText(/No named places/)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Refresh places' }))
    expect(await screen.findByText(/No named places were returned/)).toBeInTheDocument(); expect(calls).toBe(2)
  })
  it('cancels obsolete location requests and never relabels their late results', async () => {
    let finish!: () => void, oldSignal: AbortSignal | undefined
    server.use(http.post('*/api/attractions', async ({ request }) => {
      const { descriptor } = await request.json() as { descriptor: string }
      if (descriptor === 'fixture-origin-descriptor') { oldSignal = request.signal; await new Promise<void>(resolve => { finish = resolve }); return HttpResponse.json(attractionsFixture()) }
      return HttpResponse.json({ ...attractionsFixture(), places: [attractionFixture('new-park', { name: 'Fixture Jersey Park', categories: ['parks'] })] })
    }))
    const client = createQueryClient(); clients.push(client)
    const view = (selection = resolvedFixture()) => <QueryClientProvider client={client}><AttractionsPanel key={selection.descriptor} selection={selection} units="imperial" /></QueryClientProvider>
    const { rerender } = render(view())
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
    const next = { ...resolvedFixture(), descriptor: 'jersey-origin', location: { ...resolvedFixture().location, place: { ...resolvedFixture().location.place, label: 'Jersey City, NJ', city: 'Jersey City', coordinates: { lat: 40.7178, lon: -74.0431 } } } }
    rerender(view(next)); expect(await screen.findByRole('heading', { name: 'Fixture Jersey Park' })).toBeInTheDocument()
    expect(oldSignal?.aborted).toBe(true); finish()
    expect(screen.queryByRole('heading', { name: 'Fixture Museum' })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Places to explore near Jersey City, NJ' })).toBeInTheDocument()
  })
  it('reveals more loaded results without provider pagination or filter refetches', async () => {
    let calls = 0
    const data = attractionsFixture(); data.places = Array.from({ length: 25 }, (_, i) => attractionFixture(`fixture-${i}`, { name: `Fixture Museum ${i}`, distanceMeters: 100 + i }))
    server.use(http.post('*/api/attractions', () => { calls++; return HttpResponse.json(data) }))
    setup(); await screen.findByRole('heading', { name: 'Fixture Museum 0' })
    const region = screen.getByRole('region', { name: 'Places to explore near Newark, NJ' })
    expect(within(region).getAllByRole('listitem')).toHaveLength(6)
    await userEvent.click(screen.getByRole('button', { name: /Show more places/ }))
    expect(within(region).getAllByRole('listitem')).toHaveLength(12)
    for (const count of [18, 24, 25]) {
      await userEvent.click(screen.getByRole('button', { name: /Show more places/ }))
      expect(within(region).getAllByRole('listitem')).toHaveLength(count)
    } expect(calls).toBe(1)
  })
  it('loads independently of failed weather and keeps shared session units usable when storage fails', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('Unavailable') })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Unavailable') })
    let calls = 0
    server.use(http.post('*/api/attractions', () => { calls++; return HttpResponse.json(attractionsFixture()) }),
      http.post('*/api/nearby-cities', () => HttpResponse.json({ ...nearbyFixture(), cities: [] })),
      http.post('*/api/weather', () => HttpResponse.json({ error: { code: 'PROVIDER_UNAVAILABLE', message: 'Weather fixture failed.' } }, { status: 502 })))
    const client = createQueryClient(); clients.push(client)
    render(<QueryClientProvider client={client}><LocationDashboard selection={resolvedFixture()} onSelect={vi.fn()} /></QueryClientProvider>)
    expect(await screen.findByRole('heading', { name: 'Fixture Museum' })).toBeInTheDocument()
    expect(await screen.findByRole('alert')).toHaveTextContent('Weather fixture failed.')
    await userEvent.click(screen.getByRole('button', { name: '°C' }))
    expect(screen.getByText('1.6 km straight-line')).toBeInTheDocument(); expect(calls).toBe(1)
  })
  it('does not refetch attractions when weather is refreshed', async () => {
    let calls = 0
    server.use(http.post('*/api/attractions', () => { calls++; return HttpResponse.json(attractionsFixture()) }),
      http.post('*/api/nearby-cities', () => HttpResponse.json({ ...nearbyFixture(), cities: [] })),
      http.post('*/api/weather', () => HttpResponse.json(weatherFixture(Date.now()))))
    const client = createQueryClient(); clients.push(client)
    render(<QueryClientProvider client={client}><LocationDashboard selection={resolvedFixture()} onSelect={vi.fn()} /></QueryClientProvider>)
    await screen.findByText('11 mph'); await screen.findByRole('heading', { name: 'Fixture Museum' })
    await userEvent.click(screen.getByRole('button', { name: 'Refresh weather' }))
    await screen.findByRole('button', { name: 'Refresh weather' }); expect(calls).toBe(1)
  })
})
