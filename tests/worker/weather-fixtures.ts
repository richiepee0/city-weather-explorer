import type { WeatherData, WeatherResponse } from '../../shared/contracts/weather'
import { testOrigin } from './location-fixtures'

export const weatherNow = Date.parse('2026-12-21T14:00:00Z')
export function providerCurrent(now = weatherNow) {
  return { current_units: { time: 'unixtime', temperature_2m: '°C', apparent_temperature: '°C', relative_humidity_2m: '%', wind_speed_10m: 'm/s' },
    current: { time: Math.floor(now / 1000), temperature_2m: 10, apparent_temperature: 8, relative_humidity_2m: 65, wind_speed_10m: 5, weather_code: 2, is_day: 1 } }
}
export function providerHours(now = weatherNow) {
  const midnight = Math.floor(now / 86400000) * 86400
  const time = Array.from({ length: 216 }, (_, i) => midnight - 86400 + i * 3600)
  return { hourly_units: { time: 'unixtime', temperature_2m: '°C', precipitation_probability: '%', wind_speed_10m: 'm/s' },
    hourly: { time, temperature_2m: time.map(() => 10), precipitation_probability: time.map(() => 20),
      weather_code: time.map(() => 2), wind_speed_10m: time.map(() => 5) } }
}
export function weatherDataFixture(now = weatherNow): WeatherData {
  return { scope: 'full', timeZone: 'America/New_York',
    current: { time: Math.floor(now / 1000), temperatureC: 10, feelsLikeC: 8, humidity: 65, windMs: 5, code: 2, isDay: true },
    hourly: providerHours(now).hourly.time.map(time => ({ time, temperatureC: 10, windMs: 5, precipitationChance: 20, code: 2 })),
    units: { temperature: '°C', wind: 'm/s', time: 'unix-seconds' }, retrievedAt: new Date(now).toISOString(), partial: false,
    source: { name: 'Open-Meteo', url: 'https://open-meteo.com/', licence: 'CC BY 4.0' },
    unavailable: [] }
}
export const weatherFixture = (now = weatherNow): WeatherResponse => ({ ...weatherDataFixture(now), requestId: '123e4567-e89b-42d3-a456-426614174000' })
export const resolvedFixture = (label = 'Newark, NJ') => ({ location: { ...testOrigin, place: { ...testOrigin.place, label } },
  descriptor: 'fixture-origin-descriptor', expiresAt: '2026-12-21T16:00:00Z', meta: { requestId: '123e4567-e89b-42d3-a456-426614174000',
    retrievedAt: '2026-12-21T14:00:00Z', partial: false, source: { name: 'Geoapify' as const, url: 'https://www.geoapify.com/' as const,
      attribution: 'Powered by Geoapify | © OpenStreetMap contributors' as const } } })
