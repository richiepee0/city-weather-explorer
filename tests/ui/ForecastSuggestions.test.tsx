import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import { http, HttpResponse } from 'msw'
import { AttractionsPanel } from '../../src/features/attractions/AttractionsPanel'
import { LocationDashboard } from '../../src/features/weather/LocationDashboard'
import { createQueryClient } from '../../src/app/query-client'
import { recommendationAttractions, recommendationWeather } from '../worker/recommendations-fixtures'
import { nearbyFixture } from '../worker/nearby-fixtures'
import { resolvedFixture } from '../worker/weather-fixtures'
import { server } from '../mocks/server'

const clients: QueryClient[] = []
function setup(weather = recommendationWeather(), extra: { forecastFailed?: boolean; forecastStale?: boolean } = {}) {
  const client = createQueryClient(); clients.push(client)
  const view = (forecast = weather, options = extra, units: 'imperial' | 'metric' = 'imperial') => <QueryClientProvider client={client}>
    <AttractionsPanel selection={resolvedFixture()} units={units} forecast={forecast} {...options} /></QueryClientProvider>
  return { ...render(view()), view }
}
const names = () => within(screen.getByRole('region', { name: 'Places to explore near Newark, NJ' })).getAllByRole('listitem').map(item => within(item).getByRole('heading').textContent)
beforeEach(() => {
  localStorage.clear()
  server.use(http.post('*/api/attractions', () => HttpResponse.json(recommendationAttractions())))
})
afterEach(() => { clients.splice(0).forEach(client => client.clear()); vi.restoreAllMocks() })
describe('explained weather-based attraction order', () => {
  it('promotes museum candidates for precipitation, explains exact local forecast hours and retains every category', async () => {
    const forecast = recommendationWeather(); forecast.hourly.forEach(hour => { hour.precipitationChance = 75 })
    setup(forecast)
    await screen.findByRole('heading', { name: 'Fixture Museum' })
    expect(names()).toEqual(['Fixture Museum', 'Fixture Park', 'Fixture Observatory', 'Fixture Landmark'])
    expect(screen.getByText(/Precipitation chance reaches 75%/)).toBeInTheDocument()
    expect(screen.getByText(/Next three hourly forecasts/)).toBeInTheDocument()
    expect(screen.getByText('Good weather fit · Possible indoor visit')).toBeInTheDocument()
    expect(screen.getAllByText('Weather fit unconfirmed')).toHaveLength(2)
    await userEvent.click(screen.getByRole('button', { name: /^Parks/ }))
    expect(names()).toEqual(['Fixture Park'])
    expect(screen.getByText(/no places with a clear indoor classification/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Weather suggestions' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Nearest first' })).toHaveAttribute('aria-pressed', 'true')
  })
  it('supports nearest-first override and unit changes without another location/weather/attraction request', async () => {
    let calls = 0
    server.use(http.post('*/api/attractions', () => { calls++; return HttpResponse.json(recommendationAttractions()) }))
    const forecast = recommendationWeather(); forecast.hourly.forEach(hour => { hour.feelsLikeC = 0 })
    const { rerender, view } = setup(forecast)
    await screen.findByRole('heading', { name: 'Fixture Museum' })
    expect(names()[0]).toBe('Fixture Museum')
    await userEvent.click(screen.getByRole('button', { name: 'Nearest first' }))
    expect(names()[0]).toBe('Fixture Park')
    await userEvent.click(screen.getByRole('button', { name: 'Weather suggestions' }))
    expect(names()[0]).toBe('Fixture Museum')
    rerender(view(forecast, {}, 'metric'))
    expect(names()[0]).toBe('Fixture Museum')
    expect(screen.getByText(/feels-like temperatures fall to 0°C/)).toBeInTheDocument()
    expect(calls).toBe(1); expect(localStorage.length).toBe(0)
  })
  it('updates preference from the shared forecast while preserving local category filters', async () => {
    const rainy = recommendationWeather(); rainy.hourly.forEach(hour => { hour.precipitationChance = 60 })
    const { rerender, view } = setup(rainy)
    await screen.findByRole('heading', { name: 'Fixture Museum' })
    expect(names()[0]).toBe('Fixture Museum')
    rerender(view(recommendationWeather()))
    await vi.waitFor(() => expect(screen.getByText('Good weather fit · Usually outdoors')).toBeInTheDocument())
    expect(names()[0]).toBe('Fixture Park')
    await userEvent.click(screen.getByRole('button', { name: /^Museums/ }))
    expect(names()).toEqual(['Fixture Observatory', 'Fixture Museum'])
    expect(screen.getByText(/no places with a clear outdoor classification/)).toBeInTheDocument()
  })
  it('falls back to ordinary browsing on stale/failed/incomplete weather without relabeling the prior forecast as current advice', async () => {
    const forecast = recommendationWeather(); forecast.hourly.forEach(hour => { hour.precipitationChance = 60 })
    const { rerender, view } = setup(forecast)
    await screen.findByRole('heading', { name: 'Fixture Museum' })
    rerender(view(forecast, { forecastFailed: true }))
    expect(names()[0]).toBe('Fixture Park'); expect(screen.queryByText('Good weather fit · Possible indoor visit')).not.toBeInTheDocument()
    expect(screen.getByText(/paused until weather is refreshed/)).toBeInTheDocument()
    rerender(view(forecast, { forecastStale: true }))
    expect(screen.getByRole('button', { name: 'Weather suggestions' })).toBeDisabled()
    const incomplete = recommendationWeather(); incomplete.hourly.forEach(hour => { delete hour.feelsLikeC })
    rerender(view(incomplete, {}))
    expect(screen.getByText(/complete three-hour forecast is unavailable/)).toBeInTheDocument()
    expect(names()[0]).toBe('Fixture Park')
  })
  it('uses one selected-weather query for the forecast and recommendations, including StrictMode', async () => {
    let weatherCalls = 0, attractionCalls = 0
    const forecast = recommendationWeather(); forecast.hourly.forEach(hour => { hour.precipitationChance = 70 })
    server.use(http.post('*/api/weather', async ({ request }) => {
      weatherCalls++; const body = await request.json()
      expect(body).toMatchObject({ scope: 'full', hourlyFeelsLike: true })
      return HttpResponse.json(forecast)
    }), http.post('*/api/attractions', () => { attractionCalls++; return HttpResponse.json(recommendationAttractions()) }),
    http.post('*/api/nearby-cities', () => HttpResponse.json({ ...nearbyFixture(), cities: [] })))
    const client = createQueryClient(); clients.push(client)
    render(<StrictMode><QueryClientProvider client={client}><LocationDashboard selection={resolvedFixture()} onSelect={vi.fn()} /></QueryClientProvider></StrictMode>)
    expect(await screen.findByText('Good weather fit · Possible indoor visit')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Next 24 hours' })).toBeInTheDocument()
    expect(weatherCalls).toBe(1); expect(attractionCalls).toBe(1)
    await userEvent.click(screen.getByRole('button', { name: '°C' }))
    await userEvent.click(screen.getByRole('button', { name: 'Nearest first' }))
    expect(weatherCalls).toBe(1); expect(attractionCalls).toBe(1)
    expect(localStorage.length).toBe(1); expect(localStorage.getItem('cwe.units')).toBe('metric')
  })
  it('formats repeated autumn DST hours with distinct offsets and local dates', async () => {
    const now = Date.parse('2026-11-01T04:25:00Z'), forecast = recommendationWeather(now)
    vi.spyOn(Date, 'now').mockReturnValue(now)
    setup(forecast)
    await screen.findByRole('heading', { name: 'Fixture Museum' })
    const text = screen.getByText(/Next three hourly forecasts/).textContent!
    expect(text).toContain('Nov 1, 1 AM EDT'); expect(text).toContain('Nov 1, 1 AM EST'); expect(text).toContain('Nov 1, 2 AM EST')
  })
})
