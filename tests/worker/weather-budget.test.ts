import { describe, expect, it, vi } from 'vitest'
import { ApiFault } from '../../worker/http'
import { BudgetedWeather, WEATHER_DAILY_ATTEMPT_LIMIT } from '../../worker/providers/weather-budget'
import type { BudgetStorage } from '../../worker/providers/geoapify-budget'
import { weatherDataFixture, weatherNow } from './weather-fixtures'
const input = { coordinates: { lat: 40.74, lon: -74.17 }, timeZone: 'America/New_York', scope: 'full' as const }
function fixture() {
  let time = weatherNow
  const data = new Map<string, unknown>()
  let tail: Promise<unknown> = Promise.resolve()
  const storage = { transaction: vi.fn(callback => {
    const next = tail.then(() => callback({ get: async (key: string) => structuredClone(data.get(key)),
      put: async (key: string, value: unknown) => { data.set(key, structuredClone(value)) } }))
    tail = next.catch(() => {}); return next
  }) } as unknown as BudgetStorage
  const lookup = vi.fn().mockResolvedValue(weatherDataFixture())
  return { storage, lookup, create: () => new BudgetedWeather(storage, lookup, () => time), advance: (ms = 1000) => { time += ms } }
}
describe('shared weather accounting', () => {
  it('reserves two provider attempts for full weather and one for current-only', async () => {
    const f = fixture()
    for (let i = 0; i < WEATHER_DAILY_ATTEMPT_LIMIT / 2 - 1; i++) { expect((await f.create().weather(input)).ok).toBe(true); f.advance() }
    expect((await f.create().weather({ ...input, scope: 'current' })).ok).toBe(true); f.advance()
    expect(await f.create().weather(input)).toMatchObject({ ok: false, status: 429 })
    expect((await f.create().weather({ ...input, scope: 'current' })).ok).toBe(true)
    f.advance()
    expect(await f.create().weather({ ...input, scope: 'current' })).toMatchObject({ ok: false, status: 429 })
    expect(f.lookup).toHaveBeenCalledTimes(501)
  })
  it('shares pacing and provider cooldown across instances', async () => {
    const f = fixture()
    f.lookup.mockRejectedValueOnce(new ApiFault(429, 'RATE_LIMITED', 'Limited.', 60))
    expect(await f.create().weather(input)).toMatchObject({ ok: false, status: 429 })
    f.advance(2000)
    expect(await f.create().weather(input)).toMatchObject({ ok: false, retryAfterSeconds: 58 })
    expect(f.lookup).toHaveBeenCalledTimes(1)
    f.advance(58000)
    expect((await f.create().weather(input)).ok).toBe(true)
  })
  it('fails closed on accounting failure', async () => {
    const f = fixture()
    vi.mocked(f.storage.transaction).mockRejectedValueOnce(new Error('Storage failed'))
    expect(await f.create().weather(input)).toMatchObject({ ok: false, status: 503 })
    expect(f.lookup).not.toHaveBeenCalled()
  })
  it('admits only one batch under concurrent traffic', async () => {
    const f = fixture(); const budget = f.create()
    const replies = await Promise.all(Array.from({ length: 10 }, () => budget.weather(input)))
    expect(replies.filter(reply => reply.ok)).toHaveLength(1)
    expect(f.lookup).toHaveBeenCalledTimes(1)
  })
  it('resets at the next UTC day while preserving failures as charged attempts', async () => {
    const f = fixture(); f.lookup.mockRejectedValue(new ApiFault(502, 'PROVIDER_UNAVAILABLE', 'Unavailable.'))
    for (let i = 0; i < 500; i++) { await f.create().weather(input); f.advance() }
    expect(await f.create().weather(input)).toMatchObject({ ok: false, status: 429 })
    f.advance(86400000)
    expect(await f.create().weather(input)).toMatchObject({ ok: false, status: 502 })
    expect(f.lookup).toHaveBeenCalledTimes(501)
  })
})
