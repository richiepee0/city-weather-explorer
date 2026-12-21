import { describe, expect, it } from 'vitest'
import { summarizeForecast, temperatureLabel, windLabel, conditionName } from '../../shared/weather'
import type { WeatherHour } from '../../shared/contracts/weather'

function hours(start: string, count = 240): WeatherHour[] {
  return Array.from({ length: count }, (_, index) => ({ time: Date.parse(start) / 1000 + index * 3600,
    temperatureC: index % 24, windMs: 3, precipitationChance: index % 50, code: 2 }))
}
describe('local-calendar forecasts', () => {
  it.each(['America/New_York', 'America/Los_Angeles'])('handles the 23-hour spring day in %s', zone => {
    const summary = summarizeForecast(hours('2026-03-07T00:00:00Z'), zone, Date.parse('2026-03-08T12:00:00Z') / 1000)
    expect(summary.daily).toHaveLength(7)
    expect(summary.daily[0]).toMatchObject({ date: '2026-03-08', hours: 23, expectedHours: 23, complete: true })
    expect(summary.hourly).toHaveLength(24)
  })
  it.each(['America/New_York', 'America/Los_Angeles'])('handles the 25-hour fall day in %s', zone => {
    const summary = summarizeForecast(hours('2026-10-31T00:00:00Z'), zone, Date.parse('2026-11-01T12:00:00Z') / 1000)
    expect(summary.daily[0]).toMatchObject({ date: '2026-11-01', hours: 25, expectedHours: 25, complete: true })
  })
  it('uses the selected local day rather than the UTC date near midnight', () => {
    const summary = summarizeForecast(hours('2026-12-20T00:00:00Z'), 'America/Los_Angeles', Date.parse('2026-12-21T02:00:00Z') / 1000)
    expect(summary.daily[0].date).toBe('2026-12-20')
    expect(summary.daily[6].date).toBe('2026-12-26')
  })
  it('marks missing slots/measurements as partial and never substitutes zero', () => {
    const input = hours('2026-12-20T00:00:00Z')
    for (const hour of input) { hour.temperatureC = null; hour.precipitationChance = null; hour.code = null }
    const summary = summarizeForecast(input, 'America/New_York', Date.parse('2026-12-21T12:00:00Z') / 1000)
    expect(summary.daily[0]).toMatchObject({ highC: null, lowC: null, code: null, precipitationChance: null, complete: false })
    const empty = summarizeForecast([], 'America/New_York', Date.parse('2026-12-21T12:00:00Z') / 1000)
    expect(empty.daily.every(day => !day.complete && day.highC === null)).toBe(true)
  })
  it('chooses the most frequent condition, not the largest code', () => {
    const input = hours('2026-12-20T00:00:00Z')
    input.forEach(hour => { hour.code = 0 })
    input[35].code = 95
    const summary = summarizeForecast(input, 'America/New_York', Date.parse('2026-12-21T12:00:00Z') / 1000)
    expect(summary.daily[0].code).toBe(0)
  })
  it('converts canonical units and preserves unavailable/unknown conditions', () => {
    expect(temperatureLabel(0, 'imperial')).toBe('32°F')
    expect(temperatureLabel(0, 'metric')).toBe('0°C')
    expect(temperatureLabel(null, 'imperial')).toBe('Unavailable')
    expect(windLabel(5, 'imperial')).toBe('11 mph')
    expect(windLabel(5, 'metric')).toBe('18 km/h')
    expect(conditionName(999)).toBe('Conditions unavailable')
  })
})
