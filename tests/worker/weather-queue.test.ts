import { afterEach, describe, expect, it, vi } from 'vitest'
import { WeatherRequestQueue } from '../../src/features/weather/request-queue'

afterEach(() => vi.useRealTimers())
describe('weather card request scheduling', () => {
  it('serializes and paces cards after the selected weather; cancelled queued work never dispatches', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-21T12:00:00Z'))
    const queue = new WeatherRequestQueue(), active = new AbortController(), cancelled = new AbortController()
    let finish!: () => void
    const selected = queue.run('full', active.signal, () => new Promise<void>(resolve => { finish = resolve }))
    const skipped = vi.fn(), current = vi.fn().mockResolvedValue('current')
    const rejection = expect(queue.run('current', cancelled.signal, skipped)).rejects.toBeDefined()
    const card = queue.run('current', active.signal, current)
    await vi.advanceTimersByTimeAsync(0); cancelled.abort(); finish(); await selected
    await vi.advanceTimersByTimeAsync(1099); expect(current).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1); expect(await card).toBe('current'); await rejection
    expect(skipped).not.toHaveBeenCalled(); expect(current).toHaveBeenCalledTimes(1)
  })
})
