import { afterEach, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import { http, HttpResponse } from 'msw'
import { createQueryClient } from '../../src/app/query-client'
import { AttractionsPanel } from '../../src/features/attractions/AttractionsPanel'
import { attractionFixture, attractionsFixture } from '../worker/attractions-fixtures'
import { recommendationWeather } from '../worker/recommendations-fixtures'
import { resolvedFixture } from '../worker/weather-fixtures'
import { server } from '../mocks/server'

const clients: QueryClient[] = []
afterEach(() => { clients.splice(0).forEach(client => client.clear()); vi.restoreAllMocks() })
it('browses and reuses text-only restaurants without photo lookups, placeholders or credits', async () => {
  const categories: (string | undefined)[] = []; let photos = 0
  const forecast = recommendationWeather(); forecast.hourly.forEach(hour => { hour.precipitationChance = 75 })
  server.use(http.post('*/api/attractions', async ({ request }) => {
    const { category } = await request.json() as { category?: 'restaurants' }; categories.push(category)
    const data = attractionsFixture()
    if (category) data.places = [attractionFixture(category, { name: 'Fixture Restaurant', categories: ['restaurants'], sourceCategories: ['catering.restaurant'] })]
    return HttpResponse.json(data)
  }), http.post('*/api/attractions/photo', () => { photos++; return new HttpResponse(null, { status: 404 }) }))
  const client = createQueryClient(); clients.push(client)
  render(<QueryClientProvider client={client}><AttractionsPanel selection={resolvedFixture()} units="imperial" forecast={forecast} /></QueryClientProvider>)
  await screen.findByRole('heading', { name: 'Fixture Museum' })
  expect(screen.queryByRole('button', { name: /^Spas/ })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /^Manicure & pedicure/ })).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: /^Restaurants/ }))
  await screen.findByRole('heading', { name: 'Fixture Restaurant' })
  expect(screen.getByText(/Why this fits:/)).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Get directions to Fixture Restaurant on Google Maps' })).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: /^Attractions/ }))
  await screen.findByRole('heading', { name: 'Fixture Museum' })
  await userEvent.click(screen.getByRole('button', { name: /^Restaurants/ }))
  await screen.findByRole('heading', { name: 'Fixture Restaurant' })
  expect(categories).toEqual([undefined, 'restaurants']); expect(photos).toBe(0)
  expect(screen.queryByRole('img')).not.toBeInTheDocument()
  expect(screen.queryByText(/illustration|venue photo|Wikimedia|Try photo again/i)).not.toBeInTheDocument()
})
it('shows each venue once, explains its weather fit and includes local zoo filters without refetching', async () => {
  const weather = recommendationWeather(); weather.hourly.forEach(hour => { hour.precipitationChance = 75 })
  const data = attractionsFixture(); data.places = [attractionFixture('node'),
    attractionFixture('boundary', { name: 'THE FIXTURE MUSEUM', categories: ['landmarks'], sourceCategories: ['tourism.attraction'], distanceMeters: 1620 }),
    attractionFixture('zoo', { name: 'Fixture Zoo', categories: ['zoos'], sourceCategories: ['entertainment.zoo'], distanceMeters: 500 })]
  let calls = 0
  server.use(http.post('*/api/attractions', () => { calls++; return HttpResponse.json(data) }))
  const client = createQueryClient(); clients.push(client)
  render(<QueryClientProvider client={client}><AttractionsPanel selection={resolvedFixture()} units="imperial" forecast={weather} /></QueryClientProvider>)
  await screen.findByRole('heading', { name: 'Fixture Museum' })
  const region = screen.getByRole('region', { name: 'Places to explore near Newark, NJ' })
  expect(within(region).getAllByRole('listitem')).toHaveLength(2)
  const museum = screen.getByRole('heading', { name: 'Fixture Museum' }).closest('li')!
  expect(within(museum).getByText(/Why this fits:.*75%/)).toBeInTheDocument()
  expect(within(region).getByText(/Plan with care:.*zoo visit.*75%/)).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: /^Zoos/ }))
  expect(screen.queryByRole('heading', { name: 'Fixture Museum' })).not.toBeInTheDocument()
  expect(within(region).getAllByRole('listitem')).toHaveLength(1)
  expect(within(region).queryByRole('img')).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: /^Attractions/ }))
  expect(within(region).getAllByRole('listitem')).toHaveLength(2); expect(calls).toBe(1)
})
