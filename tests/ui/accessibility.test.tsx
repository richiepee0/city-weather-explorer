import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import { http, HttpResponse } from 'msw'
import App from '../../src/app/App'
import { createQueryClient } from '../../src/app/query-client'
import { resolvedFixture } from '../worker/weather-fixtures'
import { recommendationAttractions, recommendationWeather } from '../worker/recommendations-fixtures'
import { nearbyFixture } from '../worker/nearby-fixtures'
import { server } from '../mocks/server'

const clients: QueryClient[] = []
function setup() {
  const client = createQueryClient(); clients.push(client)
  return render(<QueryClientProvider client={client}><App /></QueryClientProvider>)
}
beforeEach(() => {
  const selection = resolvedFixture()
  server.use(http.post('*/api/locations/search', () => HttpResponse.json({ options: [{ reference: 'option', origin: selection.location }], meta: selection.meta })),
    http.post('*/api/locations/resolve', () => HttpResponse.json(selection)),
    http.post('*/api/weather', () => HttpResponse.json(recommendationWeather())),
    http.post('*/api/nearby-cities', () => HttpResponse.json({ ...nearbyFixture(), cities: [] })),
    http.post('*/api/attractions', () => HttpResponse.json(recommendationAttractions())))
})
afterEach(() => { clients.splice(0).forEach(client => client.clear()); vi.restoreAllMocks() })
describe('search accessibility and keyboard recovery', () => {
  it('associates validation and help with the input, returns focus and clears invalid state when edited', async () => {
    setup(); const input = screen.getByRole('textbox', { name: 'Find your city' })
    expect(input).toHaveAccessibleDescription('Search by US city name or five-digit ZIP code.')
    await userEvent.type(input, '071'); await userEvent.click(screen.getByRole('button', { name: 'Search' }))
    expect(input).toHaveFocus(); expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input).toHaveAccessibleDescription(/five-digit US ZIP code/)
    await userEvent.type(input, '02')
    expect(input).not.toHaveAttribute('aria-invalid'); expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
  it('rejects punctuation-only city input accessibly before any provider request', async () => {
    let calls = 0; server.use(http.post('*/api/locations/search', () => { calls++; return HttpResponse.json({}) }))
    setup(); const input = screen.getByRole('textbox', { name: 'Find your city' })
    await userEvent.type(input, '---'); await userEvent.click(screen.getByRole('button', { name: 'Search' }))
    expect(input).toHaveAttribute('aria-invalid', 'true'); expect(input).toHaveFocus(); expect(calls).toBe(0)
    expect(input).toHaveAccessibleDescription(/US city name/)
  })
  it('moves keyboard focus to the results and then the committed weather view without animation-frame timing', async () => {
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 0)
    setup(); const input = screen.getByRole('textbox', { name: 'Find your city' })
    await userEvent.type(input, 'Newark'); await userEvent.keyboard('{Enter}')
    const heading = await screen.findByRole('heading', { name: 'Choose a location' })
    expect(heading).toHaveFocus(); expect(heading).toHaveAccessibleDescription('Found 1 matching location.')
    await userEvent.tab(); expect(screen.getByRole('button', { name: 'Newark, NJ →' })).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Weather in Newark, NJ' })).toHaveFocus())
    expect(screen.getByRole('group', { name: 'Hourly forecast' })).toHaveAttribute('tabindex', '0')
    expect(screen.getByRole('group', { name: 'Hourly forecast' })).toHaveAccessibleDescription(/left and right arrow keys/)
  })
  it('announces an empty search and returns focus to the search input', async () => {
    server.use(http.post('*/api/locations/search', () => HttpResponse.json({ options: [], meta: resolvedFixture().meta })))
    setup(); const input = screen.getByRole('textbox', { name: 'Find your city' })
    await userEvent.type(input, 'Missing'); await userEvent.click(screen.getByRole('button', { name: 'Search' }))
    const message = await screen.findByText(/No matching US locations found/)
    expect(message.closest('[role="status"]')).not.toBeNull(); expect(input).toHaveFocus()
  })
  it('provides a readable error and keyboard recovery for malformed successful search/resolve responses', async () => {
    let badSearch = true
    server.use(http.post('*/api/locations/search', () => badSearch ? new HttpResponse('<html>private response</html>')
      : HttpResponse.json({ options: [{ reference: 'option', origin: resolvedFixture().location }], meta: resolvedFixture().meta })),
    http.post('*/api/locations/resolve', () => new HttpResponse('<html>private response</html>')))
    setup(); const input = screen.getByRole('textbox', { name: 'Find your city' })
    await userEvent.type(input, 'Newark'); await userEvent.click(screen.getByRole('button', { name: 'Search' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Location search results could not be read. Please try again.')
    expect(input).toHaveFocus(); badSearch = false
    await userEvent.click(screen.getByRole('button', { name: 'Search' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Newark, NJ →' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not select that location. Please search again.')
    expect(input).toHaveFocus(); expect(document.body.textContent).not.toContain('private response')
  })
  it('cancels an obsolete search when edited and never steals focus with its late results', async () => {
    let finish: () => void = () => {}, started = false, aborted = false
    server.use(http.post('*/api/locations/search', async ({ request }) => {
      started = true; request.signal.addEventListener('abort', () => { aborted = true })
      await new Promise<void>(resolve => { finish = resolve })
      return HttpResponse.json({ options: [{ reference: 'old', origin: resolvedFixture().location }], meta: resolvedFixture().meta })
    }))
    setup(); const input = screen.getByRole('textbox', { name: 'Find your city' })
    await userEvent.type(input, 'Newark'); await userEvent.click(screen.getByRole('button', { name: 'Search' }))
    await waitFor(() => expect(started).toBe(true)); await userEvent.type(input, ' NY'); finish()
    await waitFor(() => expect(aborted).toBe(true))
    expect(input).toHaveFocus(); expect(screen.queryByRole('heading', { name: 'Choose a location' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Search' })).toBeEnabled()
  })
})
