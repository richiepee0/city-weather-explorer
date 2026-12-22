import { describe, expect, it, vi } from 'vitest'
import { OpenMeteo } from '../../worker/providers/open-meteo'
import { providerCurrent, providerHours, weatherNow } from './weather-fixtures'
const input = { coordinates: { lat: 40.74, lon: -74.17 }, timeZone: 'America/New_York', scope: 'full' as const }
function provider(current: unknown = providerCurrent(), hourly: unknown = providerHours()) {
  const fetcher = vi.fn().mockImplementation((value: URL) => Promise.resolve(Response.json(value.searchParams.has('current') ? current : hourly)))
  return { fetcher, api: new OpenMeteo(fetcher, () => weatherNow) }
}
describe('Open-Meteo adapter', () => {
  it('adds hourly apparent temperature only for opted-in full requests, with unchanged HTTP cost', async () => {
    const hours = { ...providerHours(), hourly_units: { ...providerHours().hourly_units, apparent_temperature: '°C' },
      hourly: { ...providerHours().hourly, apparent_temperature: providerHours().hourly.time.map(() => 8) } }
    const legacy = provider(providerCurrent(), hours), enhanced = provider(providerCurrent(), hours)
    expect((await legacy.api.lookup(input)).hourly[0]).not.toHaveProperty('feelsLikeC')
    const data = await enhanced.api.lookup({ ...input, hourlyFeelsLike: true })
    expect(data.hourly[0].feelsLikeC).toBe(8); expect(data.partial).toBe(false)
    expect(legacy.fetcher).toHaveBeenCalledTimes(2); expect(enhanced.fetcher).toHaveBeenCalledTimes(2)
    const forecast = enhanced.fetcher.mock.calls.map(([url]) => url as URL).find(url => url.searchParams.has('hourly'))!
    expect(forecast.searchParams.get('hourly')!.split(',')).toHaveLength(5)
    expect(forecast.searchParams.get('hourly')).toContain('apparent_temperature')
  })
  it('preserves ordinary forecasts with explicit missing apparent temperatures, never substituting current feels-like', async () => {
    const data = await provider().api.lookup({ ...input, hourlyFeelsLike: true })
    expect(data.current!.feelsLikeC).toBe(8)
    expect(data.hourly).toHaveLength(216); expect(data.hourly.every(hour => hour.feelsLikeC === null)).toBe(true)
    expect(data.partial).toBe(true)
  })
  it('rejects incorrect apparent-temperature units/alignment instead of misreading recommendation inputs', async () => {
    for (const units of ['°F', '°C']) {
      const hours = { ...providerHours(), hourly_units: { ...providerHours().hourly_units, apparent_temperature: units },
        hourly: { ...providerHours().hourly, apparent_temperature: providerHours().hourly.time.map(() => 8) } }
      if (units === '°C') hours.hourly.apparent_temperature.pop()
      expect((await provider(providerCurrent(), hours).api.lookup({ ...input, hourlyFeelsLike: true })).unavailable).toEqual(['forecast'])
    }
  })
  it('requests distinct current and extended hourly data and normalizes canonical units', async () => {
    const { api, fetcher } = provider()
    const result = await api.lookup(input)
    expect(fetcher).toHaveBeenCalledTimes(2)
    const requests = fetcher.mock.calls.map(([url]) => url as URL)
    expect(requests.every(url => url.origin === 'https://api.open-meteo.com' && url.pathname === '/v1/forecast')).toBe(true)
    const forecast = requests.find(url => url.searchParams.has('hourly'))!
    expect(forecast.searchParams.get('timeformat')).toBe('unixtime')
    expect(forecast.searchParams.get('past_days')).toBe('1')
    expect(forecast.searchParams.get('forecast_days')).toBe('8')
    expect(result.current).toMatchObject({ temperatureC: 10, humidity: 65, windMs: 5 })
    expect(result.hourly).toHaveLength(216)
    expect(result.partial).toBe(false)
  })
  it('fetches current scope without forecast overhead', async () => {
    const { api, fetcher } = provider()
    expect((await api.lookup({ ...input, scope: 'current' })).hourly).toEqual([])
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it('preserves nulls and marks partial data', async () => {
    const current = providerCurrent(); current.current.temperature_2m = null as unknown as number
    const hours = providerHours(); hours.hourly.precipitation_probability[3] = null as unknown as number
    const result = await provider(current, hours).api.lookup(input)
    expect(result.current!.temperatureC).toBeNull()
    expect(result.hourly[3].precipitationChance).toBeNull()
    expect(result.partial).toBe(true)
  })
  it('retains current weather when forecast arrays have inconsistent lengths', async () => {
    const hours = providerHours(); hours.hourly.weather_code.pop()
    const result = await provider(providerCurrent(), hours).api.lookup(input)
    expect(result.current).not.toBeNull()
    expect(result.hourly).toEqual([])
    expect(result.unavailable).toEqual(['forecast'])
  })
  it('retains forecasts when current weather is malformed', async () => {
    const result = await provider({ current: { temperature_2m: 'warm' } }).api.lookup(input)
    expect(result.current).toBeNull()
    expect(result.hourly).toHaveLength(216)
    expect(result.unavailable).toEqual(['current'])
  })
  it('does not silently accept unexpected provider units', async () => {
    const raw = providerCurrent(); raw.current_units.temperature_2m = '°F'
    await expect(provider(raw).api.lookup({ ...input, scope: 'current' })).rejects.toMatchObject({ code: 'PROVIDER_INVALID_RESPONSE' })
  })
  it('rejects duplicate or reversed hourly instants', async () => {
    const hours = providerHours(); hours.hourly.time[2] = hours.hourly.time[1]
    expect((await provider(providerCurrent(), hours).api.lookup(input)).unavailable).toEqual(['forecast'])
  })
  it('rejects future and ancient current-condition timestamps', async () => {
    for (const delta of [7200, -90000]) {
      const raw = providerCurrent(); raw.current.time += delta
      await expect(provider(raw).api.lookup({ ...input, scope: 'current' })).rejects.toMatchObject({ code: 'PROVIDER_INVALID_RESPONSE' })
    }
  })
  it('rejects redirects without following them', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 302, headers: { Location: 'https://other.test' } }))
    await expect(new OpenMeteo(fetcher).lookup(input)).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' })
    expect(fetcher.mock.calls[0][1].redirect).toBe('manual')
  })
  it('propagates a bounded provider cooldown without retrying either call', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 429, headers: { 'Retry-After': '99999' } }))
    await expect(new OpenMeteo(fetcher).lookup(input)).rejects.toMatchObject({ status: 429, retryAfterSeconds: 3600 })
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
  it('shares the longer cooldown when current and forecast are throttled differently', async () => {
    const fetcher = vi.fn().mockImplementation((url: URL) => Promise.resolve(new Response(null, { status: 429,
      headers: { 'Retry-After': url.searchParams.has('current') ? '30' : '180' } })))
    await expect(new OpenMeteo(fetcher).lookup(input)).rejects.toMatchObject({ status: 429, retryAfterSeconds: 180 })
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
  it('times out a stalled provider and sanitizes exception text', async () => {
    const fetcher = vi.fn().mockImplementation((_url: URL, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal!.addEventListener('abort', () => reject(new Error('private upstream URL')))
    }))
    await expect(new OpenMeteo(fetcher, Date.now, 10).lookup(input)).rejects.toMatchObject({ status: 504, code: 'PROVIDER_TIMEOUT' })
  })
  it('rejects oversized streamed data and non-JSON responses', async () => {
    for (const response of [new Response('x'.repeat(256 * 1024 + 1), { headers: { 'Content-Type': 'application/json' } }), new Response('<html>error</html>')]) {
      const fetcher = vi.fn().mockImplementation(() => Promise.resolve(response.clone()))
      await expect(new OpenMeteo(fetcher).lookup(input)).rejects.toMatchObject({ code: 'PROVIDER_INVALID_RESPONSE' })
    }
  })
})
