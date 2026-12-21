import type { WeatherHour } from './contracts/weather'

export const WEATHER_FRESH_MS = 15 * 60_000
export const conditionNames: Record<number, string> = {
  0: 'Clear sky', 1: 'Mainly clear', 2: 'Partly cloudy', 3: 'Overcast', 45: 'Fog', 48: 'Freezing fog',
  51: 'Light drizzle', 53: 'Drizzle', 55: 'Heavy drizzle', 56: 'Light freezing drizzle', 57: 'Freezing drizzle',
  61: 'Light rain', 63: 'Rain', 65: 'Heavy rain', 66: 'Light freezing rain', 67: 'Freezing rain',
  71: 'Light snow', 73: 'Snow', 75: 'Heavy snow', 77: 'Snow grains',
  80: 'Light rain showers', 81: 'Rain showers', 82: 'Heavy rain showers', 85: 'Light snow showers', 86: 'Snow showers',
  95: 'Thunderstorm', 96: 'Thunderstorm with hail', 97: 'Heavy thunderstorm', 99: 'Heavy thunderstorm with hail',
}
export const conditionName = (code: number | null) => code === null ? 'Conditions unavailable' : conditionNames[code] ?? 'Conditions unavailable'
export type Units = 'imperial' | 'metric'
export function temperatureLabel(value: number | null, units: Units) {
  return value === null ? 'Unavailable' : `${Math.round(units === 'imperial' ? value * 9 / 5 + 32 : value)}${units === 'imperial' ? '°F' : '°C'}`
}
export function windLabel(value: number | null, units: Units) {
  return value === null ? 'Unavailable' : `${Math.round(value * (units === 'imperial' ? 2.236936292 : 3.6))} ${units === 'imperial' ? 'mph' : 'km/h'}`
}
export function localDateFormatter(timeZone: string) {
  const formatter = new Intl.DateTimeFormat('en', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
  return (seconds: number) => {
    const parts = formatter.formatToParts(seconds * 1000)
    const part = (type: string) => parts.find(value => value.type === type)!.value
    return `${part('year')}-${part('month')}-${part('day')}`
  }
}
export type ForecastDay = { date: string; labelTime: number; highC: number | null; lowC: number | null;
  precipitationChance: number | null; code: number | null; complete: boolean; hours: number; expectedHours: number }
export function summarizeForecast(hours: WeatherHour[], timeZone: string, now: number) {
  const dateFor = localDateFormatter(timeZone)
  const today = dateFor(now)
  const [year, month, day] = today.split('-').map(Number)
  const groups = new Map<string, WeatherHour[]>()
  for (const hour of hours) {
    const date = dateFor(hour.time)
    const group = groups.get(date) ?? []; group.push(hour); groups.set(date, group)
  }
  const daily: ForecastDay[] = Array.from({ length: 7 }, (_, index) => {
    const calendar = new Date(Date.UTC(year, month - 1, day + index))
    const date = calendar.toISOString().slice(0, 10)
    const group = groups.get(date) ?? []
    const midnight = calendar.getTime() / 1000
    const expected = Array.from({ length: 55 }, (_, hour) => midnight + (hour - 16) * 3600).filter(time => dateFor(time) === date)
    const temperatures = group.map(hour => hour.temperatureC).filter((value): value is number => value !== null)
    const chances = group.map(hour => hour.precipitationChance).filter((value): value is number => value !== null)
    // Most frequent known hourly condition; ties go to the first UTC occurrence.
    // Numeric weather codes are identifiers, never a severity ranking.
    const counts = new Map<number, number>()
    for (const hour of group) if (hour.code !== null && conditionNames[hour.code]) counts.set(hour.code, (counts.get(hour.code) ?? 0) + 1)
    const typical = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
    return { date, labelTime: expected[Math.floor(expected.length / 2)] ?? midnight,
      highC: temperatures.length ? Math.max(...temperatures) : null, lowC: temperatures.length ? Math.min(...temperatures) : null,
      precipitationChance: chances.length ? Math.max(...chances) : null, code: typical,
      complete: group.length === expected.length && group.every(hour => hour.temperatureC !== null && hour.precipitationChance !== null && hour.code !== null && !!conditionNames[hour.code]),
      hours: group.length, expectedHours: expected.length }
  })
  return { hourly: hours.filter(hour => hour.time >= now).slice(0, 24), daily }
}
