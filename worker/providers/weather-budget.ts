import { ApiFault } from '../http'
import type { BudgetStorage } from './geoapify-budget'
import type { WeatherData, WeatherLookup } from '../../shared/contracts/weather'

type State = { day: number; count: number; nextAllowedAt: number }
export type WeatherReply = { ok: true; result: WeatherData } | {
  ok: false; status: number; code: ApiFault['code']; message: string; retryAfterSeconds?: number
}
export interface WeatherService { weather(input: WeatherLookup): Promise<WeatherReply> }
export interface WeatherNamespace { getByName(name: string): WeatherService }
export const WEATHER_BUDGET_NAME = 'open-meteo-weather-v1'
export const WEATHER_DAILY_ATTEMPT_LIMIT = 1000
export class BudgetedWeather implements WeatherService {
  private readonly storage: BudgetStorage
  private readonly lookup: (input: WeatherLookup) => Promise<WeatherData>
  private readonly now: () => number
  private inFlight = false
  constructor(storage: BudgetStorage, lookup: (input: WeatherLookup) => Promise<WeatherData>, now: () => number = Date.now) {
    this.storage = storage; this.lookup = lookup; this.now = now
  }
  async weather(input: WeatherLookup): Promise<WeatherReply> {
    if (this.inFlight) return { ok: false, status: 429, code: 'RATE_LIMITED', message: 'Another weather lookup is running. Please wait.', retryAfterSeconds: 1 }
    this.inFlight = true
    let reserved = false
    try {
      await this.storage.transaction(async txn => {
        const now = this.now(); const day = Math.floor(now / 86400000)
        const previous = await txn.get<State>('weather-budget-v1')
        const state = previous && previous.day >= day ? previous : { day, count: 0, nextAllowedAt: previous?.nextAllowedAt ?? 0 }
        const cost = input.scope === 'full' ? 2 : 1
        if (state.count + cost > WEATHER_DAILY_ATTEMPT_LIMIT) throw new ApiFault(429, 'RATE_LIMITED', 'The daily weather allowance has been reached.',
          Math.max(1, Math.ceil(((state.day + 1) * 86400000 - now) / 1000)))
        if (state.nextAllowedAt > now) throw new ApiFault(429, 'RATE_LIMITED', 'Weather is temporarily limited. Please wait.', Math.max(1, Math.ceil((state.nextAllowedAt - now) / 1000)))
        await txn.put('weather-budget-v1', { day: state.day, count: state.count + cost, nextAllowedAt: now + 1000 })
      })
      reserved = true
      return { ok: true, result: await this.lookup(input) }
    } catch (error) {
      if (reserved && error instanceof ApiFault && error.status === 429) {
        try {
          await this.storage.transaction(async txn => {
            const state = await txn.get<State>('weather-budget-v1')
            if (!state) throw new Error('Missing budget')
            await txn.put('weather-budget-v1', { ...state, nextAllowedAt: Math.max(state.nextAllowedAt, this.now() + (error.retryAfterSeconds ?? 60) * 1000) })
          })
        } catch { return this.failure() }
      }
      if (error instanceof ApiFault) return { ok: false, status: error.status, code: error.code, message: error.message, retryAfterSeconds: error.retryAfterSeconds }
      return this.failure()
    } finally { this.inFlight = false }
  }
  private failure(): WeatherReply { return { ok: false, status: 503, code: 'SERVICE_UNAVAILABLE', message: 'Weather request accounting is temporarily unavailable.' } }
}
