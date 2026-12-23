import { describe, expect, it, vi } from 'vitest'
import { ApiFault } from '../../worker/http'
import { BudgetedGeoapify, GEOAPIFY_DAILY_REQUEST_LIMIT, type BudgetStorage } from '../../worker/providers/geoapify-budget'

const result = { places: [], partial: false, retrievedAt: '2026-12-19T12:00:00Z' }
const search = { type: 'city' as const, query: 'Newark' }
function fixture() {
  let time = Date.parse('2026-12-19T12:00:00Z')
  let tail: Promise<unknown> = Promise.resolve()
  const data = new Map<string, unknown>()
  const storage = { transaction: vi.fn(callback => {
    const next = tail.then(() => callback({
      get: async (key: string) => structuredClone(data.get(key)),
      put: async (key: string, value: unknown) => { data.set(key, structuredClone(value)) },
    }))
    tail = next.catch(() => {})
    return next
  }) } as unknown as BudgetStorage
  const provider = { search: vi.fn().mockResolvedValue(result), reverse: vi.fn().mockResolvedValue(result) }
  const create = () => new BudgetedGeoapify(storage, provider, () => time)
  return { storage, provider, create, setTime: (value: number) => { time = value },
    advance: (ms = 1000) => { time += ms } }
}

describe('shared outbound Geoapify budget', () => {
  it('retains a full spacing interval after delayed reservation/dispatch and persists it across instances', async () => {
    const f = fixture(), transaction = vi.mocked(f.storage.transaction).getMockImplementation()!
    vi.mocked(f.storage.transaction).mockImplementationOnce(async callback => {
      const value = await transaction(callback); f.advance(250); return value
    })
    expect((await f.create().search(search)).ok).toBe(true)
    f.advance(750) // The original reservation interval elapsed, but dispatch was later.
    expect(await f.create().reverse({ lat: 40, lon: -74 })).toMatchObject({ ok: false, status: 429 })
    f.advance(250)
    expect((await f.create().reverse({ lat: 40, lon: -74 })).ok).toBe(true)
    expect(f.provider.search).toHaveBeenCalledTimes(1); expect(f.provider.reverse).toHaveBeenCalledTimes(1)
  })
  it('does not report success when completion pacing cannot be persisted after a charged provider call', async () => {
    const f = fixture(), transaction = vi.mocked(f.storage.transaction).getMockImplementation()!
    vi.mocked(f.storage.transaction).mockImplementationOnce(transaction).mockRejectedValueOnce(new Error('Write unavailable'))
    expect(await f.create().search(search)).toMatchObject({ ok: false, status: 503 })
    expect(f.provider.search).toHaveBeenCalledTimes(1)
  })
  it('admits only one concurrent request, including when storage is awaiting a reservation', async () => {
    const f = fixture(); const budget = f.create()
    const replies = await Promise.all(Array.from({ length: 30 }, () => budget.search(search)))
    expect(replies.filter(reply => reply.ok)).toHaveLength(1)
    expect(replies.filter(reply => !reply.ok && reply.status === 429)).toHaveLength(29)
    expect(f.provider.search).toHaveBeenCalledTimes(1)
  })
  it('persists pacing across new instances and shares search/reverse allowance', async () => {
    const f = fixture()
    expect((await f.create().search(search)).ok).toBe(true)
    expect(await f.create().reverse({ lat: 40.7, lon: -74.1 })).toMatchObject({ ok: false, status: 429, retryAfterSeconds: 1 })
    f.advance()
    expect((await f.create().reverse({ lat: 40.7, lon: -74.1 })).ok).toBe(true)
    expect(f.provider.search).toHaveBeenCalledTimes(1)
    expect(f.provider.reverse).toHaveBeenCalledTimes(1)
  })
  it('keeps a lookup in flight even after the pacing interval has elapsed', async () => {
    const f = fixture(); const budget = f.create()
    let finish!: (value: typeof result) => void
    f.provider.search.mockImplementation(() => new Promise(resolve => { finish = resolve }))
    const first = budget.search(search)
    await vi.waitFor(() => expect(f.provider.search).toHaveBeenCalledTimes(1))
    f.advance(5000)
    expect(await budget.reverse({ lat: 40, lon: -74 })).toMatchObject({ ok: false, status: 429 })
    finish(result); await first
    expect(f.provider.reverse).not.toHaveBeenCalled()
  })
  it('caps daily requests across restarts, then resets at UTC midnight', async () => {
    const f = fixture()
    for (let i = 0; i < GEOAPIFY_DAILY_REQUEST_LIMIT; i++) {
      expect((await f.create().search(search)).ok).toBe(true)
      f.advance()
    }
    expect(await f.create().search(search)).toMatchObject({ ok: false, status: 429, retryAfterSeconds: 43100 })
    expect(f.provider.search).toHaveBeenCalledTimes(GEOAPIFY_DAILY_REQUEST_LIMIT)
    f.setTime(Date.parse('2026-12-20T00:00:00Z'))
    expect((await f.create().search(search)).ok).toBe(true)
  })
  it('never restores allowance after a backwards clock change', async () => {
    const f = fixture()
    await f.create().search(search)
    f.setTime(Date.parse('2026-12-18T12:00:00Z'))
    expect(await f.create().search(search)).toMatchObject({ ok: false, status: 429 })
    expect(f.provider.search).toHaveBeenCalledTimes(1)
  })
  it('counts failures and shares the provider Retry-After cooldown across instances', async () => {
    const f = fixture()
    f.provider.search.mockRejectedValueOnce(new ApiFault(429, 'RATE_LIMITED', 'Provider limited.', 60))
    expect(await f.create().search(search)).toMatchObject({ ok: false, status: 429 })
    f.advance(2000)
    expect(await f.create().search(search)).toMatchObject({ ok: false, retryAfterSeconds: 58 })
    f.advance(58_000)
    expect((await f.create().search(search)).ok).toBe(true)
    for (let i = 2; i < GEOAPIFY_DAILY_REQUEST_LIMIT; i++) { f.advance(); await f.create().search(search) }
    f.advance()
    expect(await f.create().search(search)).toMatchObject({ ok: false, status: 429 })
    expect(f.provider.search).toHaveBeenCalledTimes(GEOAPIFY_DAILY_REQUEST_LIMIT)
  })
  it('fails closed on storage failure and never calls the provider', async () => {
    const f = fixture()
    vi.mocked(f.storage.transaction).mockRejectedValueOnce(new Error('Storage unavailable'))
    expect(await f.create().search(search)).toMatchObject({ ok: false, status: 503 })
    expect(f.provider.search).not.toHaveBeenCalled()
  })
})
