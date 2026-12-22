import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadWeather } from '../../src/features/weather/api'
import { resolvedFixture, weatherFixture } from './weather-fixtures'
afterEach(() => vi.unstubAllGlobals())
describe('weather client renewal', () => {
  it('opts only the full query into hourly feels-like without making another weather request', async () => {
    const full = weatherFixture()
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json(full)).mockResolvedValueOnce(Response.json({ ...full, scope: 'current', hourly: [] }))
    vi.stubGlobal('fetch', fetcher)
    await loadWeather(resolvedFixture(), new AbortController().signal, 'full')
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({ descriptor: 'fixture-origin-descriptor', scope: 'full', hourlyFeelsLike: true })
    const current = loadWeather(resolvedFixture(), new AbortController().signal, 'current')
    await current
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({ descriptor: 'fixture-origin-descriptor', scope: 'current' })
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
  it('renews an expired descriptor exactly once and reuses it for the dependent request', async () => {
    const calls: Array<{ path: string; body: Record<string, unknown> }> = []
    vi.stubGlobal('fetch', vi.fn().mockImplementation((path: string, init: RequestInit) => {
      calls.push({ path, body: JSON.parse(init.body as string) })
      if (calls.length === 1) return Promise.resolve(Response.json({ error: { code: 'LOCATION_EXPIRED', message: 'Expired.' } }, { status: 410 }))
      if (path.endsWith('/resolve')) return Promise.resolve(Response.json({ ...resolvedFixture(), descriptor: 'renewed-origin' }))
      return Promise.resolve(Response.json(weatherFixture()))
    }))
    const result = await loadWeather(resolvedFixture(), new AbortController().signal)
    expect(result.selection.descriptor).toBe('renewed-origin')
    expect(calls.map(call => call.path)).toEqual(['/api/weather', '/api/locations/resolve', '/api/weather'])
    expect(calls[1].body.source).toBe('renewal')
    expect(calls[2].body.descriptor).toBe('renewed-origin')
  })
  it('stops after a second expiry instead of creating a renewal loop', async () => {
    const fetcher = vi.fn().mockImplementation((path: string) => Promise.resolve(path.endsWith('/resolve')
      ? Response.json({ ...resolvedFixture(), descriptor: 'renewed-origin' })
      : Response.json({ error: { code: 'LOCATION_EXPIRED', message: 'Expired.' } }, { status: 410 })))
    vi.stubGlobal('fetch', fetcher)
    await expect(loadWeather(resolvedFixture(), new AbortController().signal)).rejects.toMatchObject({ code: 'LOCATION_EXPIRED' })
    expect(fetcher).toHaveBeenCalledTimes(3)
  })
  it('allows provider identity changes on renewal when the verified geographic origin is unchanged', async () => {
    let count = 0
    vi.stubGlobal('fetch', vi.fn().mockImplementation((path: string) => {
      if (++count === 1) return Promise.resolve(Response.json({ error: { code: 'LOCATION_EXPIRED', message: 'Expired.' } }, { status: 410 }))
      if (path.endsWith('/resolve')) {
        const selection = resolvedFixture(); selection.location.place.id = 'fresh-provider-city-id'
        return Promise.resolve(Response.json(selection))
      }
      return Promise.resolve(Response.json(weatherFixture()))
    }))
    expect((await loadWeather(resolvedFixture(), new AbortController().signal)).weather.current!.temperatureC).toBe(10)
    expect(count).toBe(3)
  })
  it('does not retry ordinary failures and retains cancellation signals', async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ error: { code: 'RATE_LIMITED', message: 'Wait.', retryAfterSeconds: 60 } }, { status: 429 }))
    vi.stubGlobal('fetch', fetcher)
    const controller = new AbortController()
    await expect(loadWeather(resolvedFixture(), controller.signal)).rejects.toMatchObject({ code: 'RATE_LIMITED' })
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(fetcher.mock.calls[0][1].signal).toBe(controller.signal)
    expect(fetcher.mock.calls[0][0]).toBe('/api/weather')
  })
})
