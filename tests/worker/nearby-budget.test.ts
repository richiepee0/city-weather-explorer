import { afterEach, describe, expect, it, vi } from 'vitest'
import { BudgetedGeoapify, type BudgetStorage } from '../../worker/providers/geoapify-budget'
import { ApiFault } from '../../worker/http'
import { NearbyDiscovery } from '../../worker/providers/nearby'
import { testOrigin } from './location-fixtures'
import { nearbyPlace } from './nearby-fixtures'

afterEach(() => vi.useRealTimers())
function fixture() {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-21T12:00:00Z'))
  const data = new Map<string, unknown>()
  const storage: BudgetStorage = { transaction: async callback => callback({ get: async <T>(key: string) => structuredClone(data.get(key)) as T, put: async (key, value) => { data.set(key, structuredClone(value)) } }) }
  const result = { places: [], partial: false, retrievedAt: new Date().toISOString() }
  const provider = { search: vi.fn().mockResolvedValue(result), reverse: vi.fn().mockResolvedValue(result) }
  return { budget: new BudgetedGeoapify(storage, provider), data, provider }
}
describe('discovery uses the existing shared budget', () => {
  it('verifies a nearby city after a slow attraction step without shortening the overall discovery deadline', async () => {
    const f = fixture(), timeouts: number[] = []
    const harrison = nearbyPlace('boundary-harrison')
    const result = (place: typeof harrison) => ({ places: [place], partial: false, retrievedAt: new Date().toISOString() })
    const reverse = vi.fn(async (point: typeof testOrigin.place.coordinates, timeoutMs = 5000) =>
      f.budget.bounded(async ms => {
        timeouts.push(ms)
        return result(point === testOrigin.place.coordinates ? testOrigin.place : harrison)
      }, Date.now() + timeoutMs))
    const candidates = vi.fn(async (_point: typeof testOrigin.place.coordinates, _offset: number, timeoutMs: number) =>
      f.budget.bounded(async ms => {
        timeouts.push(ms)
        return { candidates: [{ id: 'point-harrison', coordinates: harrison.coordinates }], partial: false, hasMore: false }
      }, Date.now() + timeoutMs))
    const discovery = new NearbyDiscovery({ reverse, candidates })
    const nearby = discovery.discover(testOrigin.place.coordinates)
    const attraction = f.budget.bounded(ms => {
      timeouts.push(ms)
      return new Promise(resolve => setTimeout(resolve, 4000))
    }, Date.now() + 15000)
    await vi.advanceTimersByTimeAsync(8000)
    await attraction
    expect(await nearby).toMatchObject({ ok: true, result: {
      cities: [{ place: { id: 'boundary-harrison' } }], partial: false, reasons: ['source_coverage'],
    } })
    expect(reverse).toHaveBeenCalledTimes(2)
    expect(candidates).toHaveBeenCalledTimes(1)
    expect(timeouts.every(ms => ms > 0 && ms <= 5000)).toBe(true)
    expect(f.data.get('budget-v1')).toMatchObject({ count: 4 })
  })
  it('serializes concurrent nearby/attraction steps with shared pacing and the same counter', async () => {
    const f = fixture(), order: string[] = []
    const first = f.budget.bounded(async () => { order.push('nearby'); return 'nearby' }, Date.now() + 5000)
    const second = f.budget.bounded(async () => { order.push('attractions'); return 'attractions' }, Date.now() + 5000)
    await vi.advanceTimersByTimeAsync(0)
    expect(order).toEqual(['nearby'])
    await vi.advanceTimersByTimeAsync(1000)
    expect(await first).toBe('nearby'); expect(await second).toBe('attractions')
    expect(order).toEqual(['nearby', 'attractions']); expect(f.data.get('budget-v1')).toMatchObject({ count: 2 })
  })
  it('expires queued work on time without later dispatch or a provider reservation', async () => {
    const f = fixture()
    let finish!: () => void
    const first = f.budget.bounded(() => new Promise<void>(resolve => { finish = resolve }), Date.now() + 5000)
    const skipped = vi.fn().mockResolvedValue('not expected')
    const expired = expect(f.budget.bounded(skipped, Date.now() + 200)).rejects.toMatchObject({ status: 504 })
    await vi.advanceTimersByTimeAsync(201); await expired
    expect(skipped).not.toHaveBeenCalled()
    finish(); await first; await vi.advanceTimersByTimeAsync(2000)
    expect(skipped).not.toHaveBeenCalled(); expect(f.data.get('budget-v1')).toMatchObject({ count: 1 })
  })
  it('bounds the internal queue instead of accumulating unbounded discovery work', async () => {
    const f = fixture()
    let finish!: () => void
    const first = f.budget.bounded(() => new Promise<void>(resolve => { finish = resolve }), Date.now() + 15000)
    const others = Array.from({ length: 7 }, () => f.budget.bounded(async () => 'queued', Date.now() + 15000))
    await expect(f.budget.bounded(async () => 'overflow', Date.now() + 15000)).rejects.toMatchObject({ status: 429, retryAfterSeconds: 1 })
    await vi.advanceTimersByTimeAsync(0); finish(); await first
    await vi.advanceTimersByTimeAsync(8000); await Promise.all(others)
    expect(f.data.get('budget-v1')).toMatchObject({ count: 8 })
  })
  it('paces Places/canonical calls after ordinary geocoding and charges the same durable counter', async () => {
    const f = fixture(); await f.budget.search({ type: 'city', query: 'Newark' })
    const places = vi.fn().mockResolvedValue({ candidates: [] })
    const work = f.budget.bounded(places, Date.now() + 5000)
    await vi.advanceTimersByTimeAsync(999); expect(places).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1); await work
    expect(places).toHaveBeenCalledTimes(1)
    expect(f.data.get('budget-v1')).toMatchObject({ count: 2 })
    expect(await f.budget.reverse({ lat: 40, lon: -74 })).toMatchObject({ ok: false, status: 429 })
  })
  it('cannot bypass daily cap, persistent provider cooldown or an exhausted deadline', async () => {
    const f = fixture(), call = vi.fn().mockResolvedValue({})
    f.data.set('budget-v1', { day: Math.floor(Date.now() / 86400000), count: 100, nextAllowedAt: 0 })
    await expect(f.budget.bounded(call, Date.now() + 5000)).rejects.toMatchObject({ status: 429 })
    f.data.set('budget-v1', { day: Math.floor(Date.now() / 86400000), count: 1, nextAllowedAt: Date.now() + 60000 })
    await expect(f.budget.bounded(call, Date.now() + 5000)).rejects.toMatchObject({ status: 429, retryAfterSeconds: 60 })
    await expect(f.budget.bounded(call, Date.now())).rejects.toBeInstanceOf(ApiFault)
    expect(call).not.toHaveBeenCalled()
  })
  it('persists a Places 429 cooldown and retains its charged reservation after failure', async () => {
    const f = fixture(), call = vi.fn().mockRejectedValue(new ApiFault(429, 'RATE_LIMITED', 'Wait.', 90))
    await expect(f.budget.bounded(call, Date.now() + 5000)).rejects.toMatchObject({ status: 429 })
    expect(f.data.get('budget-v1')).toMatchObject({ count: 1, nextAllowedAt: Date.now() + 90000 })
    expect(await f.budget.search({ type: 'city', query: 'Newark' })).toMatchObject({ ok: false, retryAfterSeconds: 90 })
    expect(f.provider.search).not.toHaveBeenCalled()
  })
})
