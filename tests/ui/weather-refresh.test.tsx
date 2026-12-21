import { act, renderHook } from '@testing-library/react'
import { QueryClientProvider, focusManager, onlineManager, type QueryClient } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { useWeather } from '../../src/features/weather/useWeather'
import { createQueryClient } from '../../src/app/query-client'
import { WEATHER_FRESH_MS } from '../../shared/weather'
import { resolvedFixture, weatherFixture, weatherNow } from '../worker/weather-fixtures'
const clients: QueryClient[] = []
let visibility = 'visible'
function setup(response: () => Response = () => Response.json(weatherFixture(Date.now()))) {
  const client = createQueryClient(); clients.push(client)
  const fetcher = vi.fn().mockImplementation(() => Promise.resolve(response()))
  vi.stubGlobal('fetch', fetcher)
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  return { ...renderHook(() => useWeather(resolvedFixture()), { wrapper }), fetcher }
}
const flush = async (ms = 20) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms) }) }
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(weatherNow); visibility = 'visible'
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility as DocumentVisibilityState)
  focusManager.setFocused(true); onlineManager.setOnline(true)
})
afterEach(() => { clients.splice(0).forEach(client => client.clear()); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); focusManager.setFocused(undefined); onlineManager.setOnline(true) })
describe('foreground weather refresh', () => {
  it('refreshes on the 15-minute interval, pauses while hidden, and deduplicates stale return events', async () => {
    const { result, fetcher } = setup(); await flush()
    expect(result.current.isSuccess).toBe(true)
    expect(fetcher).toHaveBeenCalledTimes(1)
    await flush(WEATHER_FRESH_MS)
    expect(fetcher).toHaveBeenCalledTimes(2)
    act(() => { visibility = 'hidden'; focusManager.setFocused(false); document.dispatchEvent(new Event('visibilitychange')) })
    await flush(WEATHER_FRESH_MS * 3)
    expect(fetcher).toHaveBeenCalledTimes(2)
    act(() => { visibility = 'visible'; document.dispatchEvent(new Event('visibilitychange')); focusManager.setFocused(true); window.dispatchEvent(new Event('focus')) })
    await flush()
    expect(fetcher).toHaveBeenCalledTimes(3)
  })
  it('does not refetch fresh weather on a quick return', async () => {
    const { fetcher } = setup(); await flush()
    act(() => { visibility = 'hidden'; focusManager.setFocused(false); document.dispatchEvent(new Event('visibilitychange')) })
    await flush(1000)
    act(() => { visibility = 'visible'; document.dispatchEvent(new Event('visibilitychange')); focusManager.setFocused(true) })
    await flush()
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it('honors Retry-After without a rapid automatic or focus-triggered retry loop', async () => {
    const { result, fetcher } = setup(() => Response.json({ error: { code: 'RATE_LIMITED', message: 'Wait.', retryAfterSeconds: 3600 } }, { status: 429 }))
    await flush()
    expect(result.current.limited).toBe(true)
    act(() => result.current.refresh())
    await flush(WEATHER_FRESH_MS)
    act(() => { focusManager.setFocused(false); focusManager.setFocused(true) })
    await flush()
    expect(fetcher).toHaveBeenCalledTimes(1)
    await flush(3600000 - WEATHER_FRESH_MS + 20)
    expect(fetcher.mock.calls.length).toBeLessThanOrEqual(2)
  })
  it('waits until a hidden page becomes visible before its first request', async () => {
    visibility = 'hidden'; focusManager.setFocused(false)
    const { fetcher } = setup(); await flush()
    expect(fetcher).not.toHaveBeenCalled()
    act(() => { visibility = 'visible'; document.dispatchEvent(new Event('visibilitychange')); focusManager.setFocused(true) })
    await flush()
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
})
