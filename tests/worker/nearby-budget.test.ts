import { afterEach, describe, expect, it, vi } from 'vitest'
import { BudgetedGeoapify, type BudgetStorage } from '../../worker/providers/geoapify-budget'
import { ApiFault } from '../../worker/http'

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
