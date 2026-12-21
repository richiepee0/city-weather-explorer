import { DurableObject } from 'cloudflare:workers'
import { coordinatesSchema, locationSearchRequestSchema, type LocationSearchRequest } from '../shared/contracts/location'
import { BudgetedGeoapify, type BudgetReply } from './providers/geoapify-budget'
import { Geoapify } from './providers/geoapify'
import { weatherLookupSchema, type WeatherLookup } from '../shared/contracts/weather'
import { BudgetedWeather, type WeatherReply } from './providers/weather-budget'
import { OpenMeteo } from './providers/open-meteo'

type BudgetEnv = { GEOAPIFY_API_KEY?: string; UPSTREAM_LOOKUPS_ENABLED?: string; WEATHER_LOOKUPS_ENABLED?: string }
export class GeoapifyBudget extends DurableObject<BudgetEnv> {
  private readonly provider: BudgetedGeoapify
  private readonly weatherProvider: BudgetedWeather
  constructor(ctx: DurableObjectState, env: BudgetEnv) {
    super(ctx, env)
    this.provider = new BudgetedGeoapify(ctx.storage, new Geoapify(env.GEOAPIFY_API_KEY ?? ''))
    this.weatherProvider = new BudgetedWeather(ctx.storage, input => new OpenMeteo().lookup(input))
  }
  private disabled(): BudgetReply | null {
    if (this.env.UPSTREAM_LOOKUPS_ENABLED !== 'true' || !this.env.GEOAPIFY_API_KEY || this.env.GEOAPIFY_API_KEY.startsWith('replace-with-')) {
      return { ok: false, status: 503, code: 'SERVICE_UNAVAILABLE', message: 'Location lookups are not enabled or configured.' }
    }
    return null
  }
  async search(input: LocationSearchRequest): Promise<BudgetReply> {
    const disabled = this.disabled()
    if (disabled) return disabled
    const parsed = locationSearchRequestSchema.safeParse(input)
    if (!parsed.success) return { ok: false, status: 400, code: 'INVALID_INPUT', message: 'Enter a valid city or ZIP.' }
    return this.provider.search(parsed.data)
  }
  async reverse(coordinates: { lat: number; lon: number }): Promise<BudgetReply> {
    const disabled = this.disabled()
    if (disabled) return disabled
    const parsed = coordinatesSchema.safeParse(coordinates)
    if (!parsed.success) return { ok: false, status: 400, code: 'INVALID_INPUT', message: 'Enter valid coordinates.' }
    return this.provider.reverse(parsed.data)
  }
  async weather(input: WeatherLookup): Promise<WeatherReply> {
    if (this.env.WEATHER_LOOKUPS_ENABLED !== 'true') return { ok: false, status: 503, code: 'SERVICE_UNAVAILABLE', message: 'Weather lookups are not enabled yet.' }
    const parsed = weatherLookupSchema.safeParse(input)
    if (!parsed.success) return { ok: false, status: 400, code: 'INVALID_INPUT', message: 'Select a valid weather location.' }
    return this.weatherProvider.weather(parsed.data)
  }
}
