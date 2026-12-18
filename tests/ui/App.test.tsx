import { afterEach, describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import { http, HttpResponse } from 'msw'
import App from '../../src/app/App'
import { createQueryClient } from '../../src/app/query-client'
import { server } from '../mocks/server'

const clients: QueryClient[] = []

function renderApp() {
  const client = createQueryClient()
  clients.push(client)
  return render(<QueryClientProvider client={client}><App /></QueryClientProvider>)
}

afterEach(() => { clients.splice(0).forEach((client) => client.clear()) })

describe('foundation interface', () => {
  it('renders the project shell and confirms the API is reachable', async () => {
    renderApp()
    expect(screen.getByRole('heading', { name: 'Your city. Your day.' })).toBeInTheDocument()
    expect(screen.getByText('City and ZIP code search is coming next.')).toBeInTheDocument()
    expect(await screen.findByText('Service available')).toBeInTheDocument()
  })

  it('shows a recoverable failure without automatic request retries', async () => {
    let calls = 0
    server.use(http.get('*/api/health', () => {
      calls += 1
      return calls === 1
        ? new HttpResponse(null, { status: 503 })
        : HttpResponse.json({ status: 'ok', service: 'city-weather-explorer' })
    }))
    renderApp()
    expect(await screen.findByText('Service unavailable')).toBeInTheDocument()
    expect(calls).toBe(1)
    await userEvent.click(screen.getByRole('button', { name: 'Check again' }))
    expect(await screen.findByText('Service available')).toBeInTheDocument()
    expect(calls).toBe(2)
  })

  it('does not treat a malformed service response as healthy', async () => {
    server.use(http.get('*/api/health', () => HttpResponse.json({ status: 'ok', service: 'another-app' })))
    renderApp()
    expect(await screen.findByText('Service unavailable')).toBeInTheDocument()
    expect(screen.getByText('We could not confirm service availability. Please try again.')).toBeInTheDocument()
  })

  it('shows a friendly validation failure when a successful response is HTML', async () => {
    server.use(http.get('*/api/health', () => new HttpResponse('<html>Not JSON</html>', {
      headers: { 'Content-Type': 'text/html' },
    })))
    renderApp()
    expect(await screen.findByText('Service unavailable')).toBeInTheDocument()
    expect(screen.getByText('We could not confirm service availability. Please try again.')).toBeInTheDocument()
  })
})
