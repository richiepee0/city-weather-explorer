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
  await userEvent.click(screen.getByRole('button', { name: /^All places/ }))
  expect(within(region).getAllByRole('listitem')).toHaveLength(2); expect(calls).toBe(1)
})
