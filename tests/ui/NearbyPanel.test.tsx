import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import { http, HttpResponse } from 'msw'
import { NearbyPanel } from '../../src/features/nearby/NearbyPanel'
import { LocationDashboard } from '../../src/features/weather/LocationDashboard'
import { createQueryClient } from '../../src/app/query-client'
import { nearbyFixture } from '../worker/nearby-fixtures'
import { attractionsFixture } from '../worker/attractions-fixtures'
import { resolvedFixture, weatherFixture } from '../worker/weather-fixtures'
import { server } from '../mocks/server'

const clients: QueryClient[] = []
function wrap(view: React.ReactNode) {
  const client = createQueryClient(); clients.push(client)
  return render(<QueryClientProvider client={client}>{view}</QueryClientProvider>)
}
beforeEach(() => localStorage.clear())
afterEach(() => { clients.splice(0).forEach(client => client.clear()); vi.restoreAllMocks() })
describe('nearby city comparisons', () => {
  it.each([
    ['deadline', /did not finish in time/i],
    ['provider_failure', /service could not finish/i],
    ['lookup_limit', /could not finish verifying/i],
  ])('distinguishes incomplete %s discovery from a completed empty search', async (reason, message) => {
    let calls = 0
    server.use(http.post('*/api/nearby-cities', () => {
      calls++
      const data = nearbyFixture(); data.cities = []; data.meta.partial = true
      return HttpResponse.json({ ...data, meta: { ...data.meta, reasons: ['source_coverage', reason] } })
    }))
    wrap(<NearbyPanel selection={resolvedFixture()} units="imperial" onSelect={vi.fn()} />)
    expect(await screen.findByText(message)).toBeInTheDocument()
    expect(screen.queryByText(/No verified nearby cities/)).not.toBeInTheDocument()
    expect(calls).toBe(1)
  })
  it('keeps previously verified cities with an honest label when a refresh returns incomplete empty results', async () => {
    let calls = 0
    server.use(http.post('*/api/nearby-cities', () => {
      const data = nearbyFixture()
      return HttpResponse.json(++calls === 1 ? data : { ...data, cities: [], meta: { ...data.meta, partial: true, reasons: ['source_coverage', 'deadline'] } })
    }), http.post('*/api/weather', () => {
      const data = weatherFixture(Date.now()); data.scope = 'current'; data.hourly = []
      return HttpResponse.json(data)
    }))
    wrap(<NearbyPanel selection={resolvedFixture()} units="imperial" onSelect={vi.fn()} />)
    await screen.findByRole('heading', { name: 'Harrison, NJ' })
    await userEvent.click(screen.getByRole('button', { name: 'Refresh cities' }))
    expect(await screen.findByText(/Showing previously verified cities/)).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Harrison, NJ' })).toBeInTheDocument()
    expect(screen.queryByText(/No verified nearby cities/)).not.toBeInTheDocument()
    expect(calls).toBe(2)
  })
  it('shares units, isolates card failures, uses current-only weather and selects a city without geocoding', async () => {
    let discoveries = 0
    const scopes: string[] = [], select = vi.fn()
    server.use(http.post('*/api/attractions', () => HttpResponse.json({ ...attractionsFixture(), places: [] })),
      http.post('*/api/nearby-cities', () => { discoveries++; return HttpResponse.json(nearbyFixture()) }),
      http.post('*/api/weather', async ({ request }) => {
        const body = await request.json() as { descriptor: string; scope: string }; scopes.push(body.scope)
        if (body.descriptor === 'fixture-Kearny') return HttpResponse.json({ error: { code: 'PROVIDER_UNAVAILABLE', message: 'Fixture failure.' } }, { status: 502 })
        const data = weatherFixture(Date.now()); data.scope = body.scope as 'full' | 'current'; if (body.scope === 'current') data.hourly = []
        return HttpResponse.json(data)
      }))
    wrap(<LocationDashboard selection={resolvedFixture()} onSelect={select} />)
    await userEvent.click(screen.getByRole('button', { name: 'Nearby cities' }))
    const sidebar = await screen.findByRole('complementary', { name: 'Nearby cities' })
    expect(await within(sidebar).findByText('50°F', {}, { timeout: 5000 })).toBeInTheDocument()
    expect(await within(sidebar).findByText(/Fixture failure/, {}, { timeout: 5000 })).toBeInTheDocument()
    expect(within(sidebar).getByText('1.0 mi straight-line')).toBeInTheDocument()
    expect(scopes).toEqual(['full', 'current', 'current'])
    await userEvent.click(screen.getByRole('button', { name: '°C' }))
    expect(within(sidebar).getByText('10°C')).toBeInTheDocument()
    expect(within(sidebar).getByText('1.6 km straight-line')).toBeInTheDocument()
    expect(scopes).toHaveLength(3); expect(discoveries).toBe(1)
    await userEvent.click(within(sidebar).getByRole('button', { name: 'Explore Harrison' }))
    expect(select).toHaveBeenCalledWith(nearbyFixture().cities[0].selection)
    expect(localStorage.length).toBe(1); expect(localStorage.getItem('cwe.units')).toBe('metric')
  })
  it('shows bounded empty coverage and preserves the prior list on a manual refresh failure', async () => {
    let calls = 0
    server.use(http.post('*/api/nearby-cities', () => ++calls === 1 ? HttpResponse.json({ ...nearbyFixture(), cities: [] }) : HttpResponse.json({ error: { code: 'PROVIDER_UNAVAILABLE', message: 'Discovery failed.' } }, { status: 502 })))
    wrap(<NearbyPanel selection={resolvedFixture()} units="imperial" onSelect={vi.fn()} />)
    expect(await screen.findByText(/No verified nearby cities/)).toBeInTheDocument()
    expect(screen.getByText(/may omit nearby cities/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Refresh cities' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('showing the previous city list')
    expect(screen.getByText(/No verified nearby cities/)).toBeInTheDocument(); expect(calls).toBe(2)
  })
  it('uses newly issued card descriptors after a list refresh while reusing fresh weather data', async () => {
    let discoveries = 0
    const descriptors: string[] = []
    server.use(http.post('*/api/nearby-cities', () => {
      const data = nearbyFixture(); data.cities = data.cities.slice(0, 1)
      data.cities[0].selection.descriptor = ++discoveries === 1 ? 'first-card-origin' : 'fresh-card-origin'
      return HttpResponse.json(data)
    }), http.post('*/api/weather', async ({ request }) => {
      descriptors.push((await request.json() as { descriptor: string }).descriptor)
      const data = weatherFixture(Date.now()); data.scope = 'current'; data.hourly = []
      return HttpResponse.json(data)
    }))
    wrap(<NearbyPanel selection={resolvedFixture()} units="imperial" onSelect={vi.fn()} />)
    await screen.findByText('50°F', {}, { timeout: 5000 })
    await userEvent.click(screen.getByRole('button', { name: 'Refresh cities' }))
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Refresh cities' })).not.toBeDisabled())
    expect(descriptors).toEqual(['first-card-origin'])
    await userEvent.click(screen.getByRole('button', { name: 'Refresh card for Harrison, NJ' }))
    await vi.waitFor(() => expect(descriptors).toEqual(['first-card-origin', 'fresh-card-origin']), { timeout: 5000 })
  })
  it('cancels old discovery and never displays its late result under a new origin', async () => {
    let finish!: () => void, oldSignal: AbortSignal | undefined
    server.use(http.post('*/api/nearby-cities', async ({ request }) => {
      const { descriptor } = await request.json() as { descriptor: string }
      if (descriptor === 'fixture-origin-descriptor') { oldSignal = request.signal; await new Promise<void>(resolve => { finish = resolve }); return HttpResponse.json(nearbyFixture()) }
      return HttpResponse.json({ ...nearbyFixture(), cities: [] })
    }))
    const client = createQueryClient(); clients.push(client)
    const view = (selection = resolvedFixture()) => <QueryClientProvider client={client}><NearbyPanel key={selection.descriptor} selection={selection} units="imperial" onSelect={vi.fn()} /></QueryClientProvider>
    const { rerender } = render(view())
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
    const next = { ...resolvedFixture(), descriptor: 'new-origin', location: { ...resolvedFixture().location, place: { ...resolvedFixture().location.place, city: 'Jersey City', label: 'Jersey City, NJ', coordinates: { lat: 40.7178, lon: -74.0431 } } } }
    rerender(view(next)); expect(await screen.findByText(/No verified nearby cities/)).toBeInTheDocument()
    expect(oldSignal?.aborted).toBe(true); finish()
    expect(screen.queryByText('Harrison, NJ')).not.toBeInTheDocument()
  })
})
