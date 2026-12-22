import { act, renderHook } from '@testing-library/react'
import { QueryClientProvider, focusManager, onlineManager, type QueryClient } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { useAttractions } from '../../src/features/attractions/useAttractions'
import { createQueryClient } from '../../src/app/query-client'
import { attractionsFixture } from '../worker/attractions-fixtures'
import { resolvedFixture } from '../worker/weather-fixtures'

const clients: QueryClient[] = []
function setup(reply: () => Response = () => Response.json(attractionsFixture())) {
  const client = createQueryClient(); clients.push(client)
  const fetcher = vi.fn().mockImplementation(() => Promise.resolve(reply())); vi.stubGlobal('fetch', fetcher)
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  return { ...renderHook(() => useAttractions(resolvedFixture()), { wrapper }), fetcher }
}
const flush = async (ms = 20) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms) }) }
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-21T14:00:00Z')); focusManager.setFocused(true); onlineManager.setOnline(true) })
afterEach(() => { clients.splice(0).forEach(client => client.clear()); vi.unstubAllGlobals(); vi.useRealTimers(); focusManager.setFocused(undefined); onlineManager.setOnline(true) })
describe('attraction refresh and cooldown policy', () => {
  it('reuses the loaded list through focus/reconnect and only refreshes explicitly when stale', async () => {
    const { result, fetcher } = setup(); await flush()
    expect(result.current.isSuccess).toBe(true)
    await flush(3600001)
    act(() => { focusManager.setFocused(false); onlineManager.setOnline(false); focusManager.setFocused(true); onlineManager.setOnline(true) })
    await flush(); expect(result.current.isStale).toBe(true); expect(fetcher).toHaveBeenCalledTimes(1)
    act(() => result.current.refresh()); await flush(); expect(fetcher).toHaveBeenCalledTimes(2)
  })
  it('blocks manual retries during Retry-After, then permits one recovery request', async () => {
    let calls = 0
    const { result, fetcher } = setup(() => ++calls === 1 ? Response.json({ error: { code: 'RATE_LIMITED', message: 'Wait.', retryAfterSeconds: 60 } }, { status: 429 }) : Response.json(attractionsFixture()))
    await flush(); expect(result.current.limited).toBe(true)
    act(() => result.current.refresh()); await flush(30000)
    expect(fetcher).toHaveBeenCalledTimes(1)
    await flush(30010); expect(result.current.limited).toBe(false)
    act(() => result.current.refresh()); await flush(); expect(fetcher).toHaveBeenCalledTimes(2); expect(result.current.isSuccess).toBe(true)
  })
})
