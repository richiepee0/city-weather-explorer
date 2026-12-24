import { afterEach, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import { http, HttpResponse } from 'msw'
import { createQueryClient } from '../../src/app/query-client'
import { AttractionsPanel } from '../../src/features/attractions/AttractionsPanel'
import { AttractionPhoto } from '../../src/features/attractions/AttractionPhoto'
import { attractionFixture, attractionsFixture } from '../worker/attractions-fixtures'
import { recommendationWeather } from '../worker/recommendations-fixtures'
import { resolvedFixture } from '../worker/weather-fixtures'
import { server } from '../mocks/server'

const photo = { url: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Fixture.jpg/640px-Fixture.jpg', pageUrl: 'https://commons.wikimedia.org/wiki/File:Fixture.jpg',
  author: 'Fixture Author', license: 'CC BY-SA 4.0' as const, licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/' }
const clients: QueryClient[] = []
afterEach(() => { clients.splice(0).forEach(client => client.clear()); vi.restoreAllMocks() })
it('renders a credited, lazy venue image with no referrer and an honest fallback after image failure', () => {
  render(<AttractionPhoto place={attractionFixture('a', { photo })} />)
  const image = screen.getByRole('img', { name: 'Fixture Museum' })
  expect(image).toHaveAttribute('loading', 'lazy'); expect(image).toHaveAttribute('referrerpolicy', 'no-referrer')
  expect(screen.getByRole('link', { name: 'CC BY-SA 4.0' })).toHaveAttribute('href', photo.licenseUrl)
  expect(screen.getByText(/Fixture Author/)).toBeInTheDocument()
  fireEvent.error(image)
  expect(screen.queryByRole('img')).not.toBeInTheDocument()
  expect(screen.getByText('Museum illustration')).toBeInTheDocument(); expect(screen.getByText('Venue photo unavailable')).toBeInTheDocument()
})
it('loads restaurants on selection, reuses photos and keeps paused self-care choices absent', async () => {
  const categories: (string | undefined)[] = [], photos: string[] = []
  server.use(http.post('*/api/attractions', async ({ request }) => {
    const { category } = await request.json() as { category?: 'restaurants' | 'spas' | 'nails' }; categories.push(category)
    const data = attractionsFixture()
    if (category) data.places = [attractionFixture(category, { name: `Fixture ${category}`, categories: [category],
      sourceCategories: [category === 'restaurants' ? 'catering.restaurant' : category === 'spas' ? 'service.beauty.spa' : 'service.beauty'] })]
    return HttpResponse.json(data)
  }), http.post('*/api/attractions/photo', async ({ request }) => {
    const { placeId } = await request.json() as { placeId: string }; photos.push(placeId)
    return HttpResponse.json({ placeId, photo })
  }))
  const client = createQueryClient(); clients.push(client)
  render(<QueryClientProvider client={client}><AttractionsPanel selection={resolvedFixture()} units="imperial" forecast={recommendationWeather()} /></QueryClientProvider>)
  await screen.findByRole('heading', { name: 'Fixture Museum' }); expect(categories).toEqual([undefined])
  expect(screen.queryByRole('button', { name: /^Spas/ })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /^Manicure & pedicure/ })).not.toBeInTheDocument()
  for (const [label, category] of [['Restaurants', 'restaurants']]) {
    await userEvent.click(screen.getByRole('button', { name: new RegExp(`^${label}`) }))
    await screen.findByRole('heading', { name: `Fixture ${category}` })
    expect(await screen.findByRole('img', { name: `Fixture ${category}` })).toHaveAttribute('src', photo.url)
  }
  await userEvent.click(screen.getByRole('button', { name: /^Restaurants/ })); await screen.findByRole('heading', { name: 'Fixture restaurants' })
  expect(categories).toEqual([undefined, 'restaurants'])
  expect(photos.filter(value => value === 'restaurants')).toHaveLength(1)
})
it('shows each venue once, explains its weather fit and includes local zoo filters without refetching', async () => {
  const weather = recommendationWeather(); weather.hourly.forEach(hour => { hour.precipitationChance = 75 })
  const data = attractionsFixture(); data.places = [attractionFixture('node', { photo }),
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
  expect(screen.getByText('Zoo illustration')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: /^Attractions/ }))
  expect(within(region).getAllByRole('listitem')).toHaveLength(2); expect(calls).toBe(1)
})
it('rechecks photos after refreshing the place list following a coordinator registry restart', async () => {
  let lists = 0, photos = 0
  server.use(http.post('*/api/attractions', () => {
    const data = attractionsFixture(); data.places = [attractionFixture()]
    data.meta.retrievedAt = new Date(Date.now() + lists++).toISOString()
    return HttpResponse.json(data)
  }), http.post('*/api/attractions/photo', async ({ request }) => {
    const { placeId } = await request.json() as { placeId: string }; photos++
    return lists === 1 ? HttpResponse.json({ error: { code: 'INVALID_INPUT', message: 'Refresh places before requesting this venue photo.' } }, { status: 400 })
      : HttpResponse.json({ placeId, photo })
  }))
  const client = createQueryClient(); clients.push(client)
  render(<QueryClientProvider client={client}><AttractionsPanel selection={resolvedFixture()} units="imperial" /></QueryClientProvider>)
  await screen.findByText('Refresh places to find this photo')
  await userEvent.click(screen.getByRole('button', { name: /^Refresh places$/ }))
  expect(await screen.findByRole('img', { name: 'Fixture Museum' })).toHaveAttribute('src', photo.url)
  expect(photos).toBe(2)
})
it('gives the photo retry button a visible-text-compatible accessible name and recovers without reloading places', async () => {
  let photos = 0
  const data = attractionsFixture(); data.places = [attractionFixture()]
  server.use(http.post('*/api/attractions', () => HttpResponse.json(data)),
    http.post('*/api/attractions/photo', async ({ request }) => {
      const { placeId } = await request.json() as { placeId: string }
      return ++photos === 1 ? HttpResponse.json({ error: { code: 'SERVICE_UNAVAILABLE', message: 'Try later.' } }, { status: 503 })
        : HttpResponse.json({ placeId, photo })
    }))
  const client = createQueryClient(); clients.push(client)
  render(<QueryClientProvider client={client}><AttractionsPanel selection={resolvedFixture()} units="imperial" /></QueryClientProvider>)
  const retry = await screen.findByRole('button', { name: 'Try photo again for Fixture Museum' })
  expect(retry).toHaveTextContent('Try photo again')
  await userEvent.click(retry)
  expect(await screen.findByRole('img', { name: 'Fixture Museum' })).toHaveAttribute('src', photo.url)
  expect(photos).toBe(2)
})

it('exposes safe photo diagnostics and lets visitors retry transient metadata failures', async () => {
  let calls = 0
  const data = attractionsFixture(); data.places = [attractionFixture()]
  const current = { ...photo, url: photo.url.replace('upload.wikimedia.org', 'thumb.wikimedia.org') }
  server.use(http.post('*/api/attractions', () => HttpResponse.json(data)), http.post('*/api/attractions/photo', async ({ request }) => {
    const { placeId } = await request.json() as { placeId: string }
    return HttpResponse.json(++calls === 1 ? { placeId, photo: null, diagnostic: { status: 'metadata_unavailable', stage: 'commons', upstreamStatus: 503 } }
      : { placeId, photo: current, diagnostic: { status: 'available' } })
  }))
  const client = createQueryClient(); clients.push(client)
  render(<QueryClientProvider client={client}><AttractionsPanel selection={resolvedFixture()} units="imperial" /></QueryClientProvider>)
  const retry = await screen.findByRole('button', { name: 'Try photo again for Fixture Museum' })
  const figure = screen.getByText('Photo lookup unavailable').closest('figure')!
  expect(figure).toHaveAttribute('data-photo-status', 'metadata_unavailable')
  expect(figure).toHaveAttribute('data-photo-stage', 'commons'); expect(figure).toHaveAttribute('data-photo-http-status', '503')
  await userEvent.click(retry)
  expect(await screen.findByRole('img', { name: 'Fixture Museum' })).toHaveAttribute('src', current.url)
})
