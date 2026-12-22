import { z } from 'zod'
import { weatherDataSchema, weatherHourSchema, type WeatherData, type WeatherLookup } from '../../shared/contracts/weather'
import { ApiFault, readLimitedJson } from '../http'

type Fetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
const numberOrNull = z.number().nullable()
const currentSchema = z.object({ current_units: z.object({ time: z.literal('unixtime'), temperature_2m: z.literal('°C'),
  apparent_temperature: z.literal('°C'), relative_humidity_2m: z.literal('%'), wind_speed_10m: z.literal('m/s') }),
  current: z.object({ time: z.number().int().nonnegative(), temperature_2m: numberOrNull, apparent_temperature: numberOrNull,
    relative_humidity_2m: numberOrNull, wind_speed_10m: numberOrNull, weather_code: numberOrNull, is_day: z.union([z.literal(0), z.literal(1)]).nullable() }) })
const hoursSchema = z.object({ hourly_units: z.object({ time: z.literal('unixtime'), temperature_2m: z.literal('°C'),
  precipitation_probability: z.literal('%'), wind_speed_10m: z.literal('m/s') }),
  hourly: z.object({ time: z.array(z.number().int().nonnegative()).min(1).max(240), temperature_2m: z.array(numberOrNull).max(240),
    precipitation_probability: z.array(numberOrNull).max(240), weather_code: z.array(numberOrNull).max(240), wind_speed_10m: z.array(numberOrNull).max(240) }) })
const apparentHoursSchema = z.object({ hourly_units: z.object({ apparent_temperature: z.literal('°C').optional() }),
  hourly: z.object({ apparent_temperature: z.array(numberOrNull).max(240).optional() }) })
const badData = () => new ApiFault(502, 'PROVIDER_INVALID_RESPONSE', 'Weather data could not be read.')
export class OpenMeteo {
  private readonly fetcher: Fetcher
  private readonly now: () => number
  private readonly timeoutMs: number
  constructor(fetcher: Fetcher = (input, init) => fetch(input, init), now: () => number = Date.now, timeoutMs = 5000) {
    this.fetcher = fetcher; this.now = now; this.timeoutMs = timeoutMs
  }
  private async load(input: WeatherLookup, scope: 'current' | 'forecast') {
    const url = new URL('https://api.open-meteo.com/v1/forecast')
    const parameters = { latitude: String(input.coordinates.lat), longitude: String(input.coordinates.lon), timezone: input.timeZone,
      timeformat: 'unixtime', temperature_unit: 'celsius', wind_speed_unit: 'ms',
      ...(scope === 'current' ? { current: 'temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code,is_day' }
        : { hourly: `temperature_2m,precipitation_probability,weather_code,wind_speed_10m${input.hourlyFeelsLike ? ',apparent_temperature' : ''}`, past_days: '1', forecast_days: '8' }) }
    for (const [key, value] of Object.entries(parameters)) url.searchParams.set(key, value)
    const controller = new AbortController()
    const started = this.now()
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)
    const timeout = new ApiFault(504, 'PROVIDER_TIMEOUT', 'Weather lookup took too long. Please retry.')
    try {
      const response = await this.fetcher(url, { redirect: 'manual', signal: controller.signal, headers: { Accept: 'application/json' } })
      if (response.status === 429) {
        const raw = response.headers.get('Retry-After')
        const seconds = raw && /^\d+$/u.test(raw) ? Number(raw) : raw ? Math.ceil((Date.parse(raw) - this.now()) / 1000) : 60
        throw new ApiFault(429, 'RATE_LIMITED', 'Weather is temporarily limited. Please wait before retrying.', Number.isFinite(seconds) ? Math.min(3600, Math.max(1, seconds)) : 60)
      }
      if (!response.ok) throw new ApiFault(502, 'PROVIDER_UNAVAILABLE', 'Weather is temporarily unavailable.')
      if (!/^application\/json(?:;|$)/iu.test(response.headers.get('Content-Type') ?? '')) throw badData()
      return await readLimitedJson(response.body, 256 * 1024, Math.max(1, this.timeoutMs - (this.now() - started)),
        badData(), timeout)
    } catch (error) {
      if (error instanceof ApiFault) throw error
      if (controller.signal.aborted) throw timeout
      throw new ApiFault(502, 'PROVIDER_UNAVAILABLE', 'Weather is temporarily unavailable.')
    } finally { clearTimeout(timer) }
  }
  async lookup(input: WeatherLookup): Promise<WeatherData> {
    const currentPromise = this.current(input)
    const forecastPromise = input.scope === 'full' ? this.forecast(input) : Promise.resolve([])
    const [current, forecast] = await Promise.allSettled([currentPromise, forecastPromise])
    let throttled: ApiFault | undefined
    for (const part of [current, forecast]) {
      if (part.status === 'rejected' && part.reason instanceof ApiFault && part.reason.status === 429
        && (!throttled || (part.reason.retryAfterSeconds ?? 60) > (throttled.retryAfterSeconds ?? 60))) throttled = part.reason
    }
    if (throttled) throw throttled
    if (current.status === 'rejected' && (input.scope === 'current' || forecast.status === 'rejected')) throw current.reason
    const currentData = current.status === 'fulfilled' ? current.value : null
    const hourly = forecast.status === 'fulfilled' ? forecast.value : []
    const unavailable: Array<'current' | 'forecast'> = []
    if (current.status === 'rejected') unavailable.push('current')
    if (forecast.status === 'rejected') unavailable.push('forecast')
    const parsed = weatherDataSchema.safeParse({ scope: input.scope, timeZone: input.timeZone, current: currentData, hourly,
      units: { temperature: '°C', wind: 'm/s', time: 'unix-seconds' }, retrievedAt: new Date(this.now()).toISOString(),
      source: { name: 'Open-Meteo', url: 'https://open-meteo.com/', licence: 'CC BY 4.0' },
      partial: unavailable.length > 0 || (currentData !== null && Object.values(currentData).some(value => value === null))
        || hourly.some(hour => Object.values(hour).some(value => value === null)), unavailable })
    if (!parsed.success) throw badData()
    return parsed.data
  }
  private async current(input: WeatherLookup) {
    const parsed = currentSchema.safeParse(await this.load(input, 'current'))
    if (!parsed.success) throw badData()
    const value = parsed.data.current
    const now = this.now() / 1000
    if (value.time > now + 3600 || value.time < now - 86400) throw badData()
    const normalized = weatherDataSchema.shape.current.safeParse({ time: value.time, temperatureC: value.temperature_2m, feelsLikeC: value.apparent_temperature,
      humidity: value.relative_humidity_2m, windMs: value.wind_speed_10m, code: value.weather_code,
      isDay: value.is_day === null ? null : value.is_day === 1 })
    if (!normalized.success || normalized.data === null) throw badData()
    return normalized.data
  }
  private async forecast(input: WeatherLookup) {
    const raw = await this.load(input, 'forecast')
    const parsed = hoursSchema.safeParse(raw)
    if (!parsed.success) throw badData()
    const value = parsed.data.hourly
    if (Object.values(value).some(items => items.length !== value.time.length)
      || value.time.some((time, index) => time % 3600 !== 0 || (index > 0 && (time <= value.time[index - 1] || (time - value.time[index - 1]) % 3600 !== 0)))) throw badData()
    let feelsLike: Array<number | null> | undefined
    if (input.hourlyFeelsLike) {
      const apparent = apparentHoursSchema.safeParse(raw)
      if (!apparent.success || (apparent.data.hourly.apparent_temperature && apparent.data.hourly.apparent_temperature.length !== value.time.length)) throw badData()
      feelsLike = apparent.data.hourly_units.apparent_temperature === '°C' ? apparent.data.hourly.apparent_temperature : undefined
    }
    const normalized = z.array(weatherHourSchema).safeParse(value.time.map((time, index) => ({ time, temperatureC: value.temperature_2m[index], windMs: value.wind_speed_10m[index],
      precipitationChance: value.precipitation_probability[index], code: value.weather_code[index],
      ...(input.hourlyFeelsLike ? { feelsLikeC: feelsLike?.[index] ?? null } : {}) })))
    if (!normalized.success || !value.time.some(time => time >= this.now() / 1000 && time <= this.now() / 1000 + 3600)) throw badData()
    return normalized.data
  }
}
