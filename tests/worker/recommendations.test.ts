import { describe, expect, it } from 'vitest'
import { attractionSetting, recommendationForecast, orderAttractions, COLD_FEELS_LIKE_C, HOT_FEELS_LIKE_C } from '../../shared/recommendations'
import { summarizeForecast } from '../../shared/weather'
import { recommendationWeather } from './recommendations-fixtures'
import { attractionFixture } from './attractions-fixtures'
import { weatherNow } from './weather-fixtures'

function outlook(change: (data: ReturnType<typeof recommendationWeather>) => void = () => {}) {
  const weather = recommendationWeather(weatherNow); change(weather)
  return recommendationForecast(weather, { now: weatherNow, timeZone: weather.timeZone })
}
describe('forecast-based attraction preference', () => {
  it.each([[9.99, 'outdoor'], [10, 'indoor'], [15, 'indoor']] as const)('accounts for forecast wind at the comfort boundary %s', (windMs, preference) => {
    expect(outlook(data => { data.hourly.forEach(hour => { hour.windMs = windMs }) })).toMatchObject({ status: 'available', preference })
  })
  it.each([[49.99, 'outdoor'], [50, 'indoor'], [100, 'indoor']] as const)('uses the peak precipitation threshold %s', (chance, preference) => {
    const result = outlook(data => { data.hourly.find(hour => hour.time === weatherNow / 1000 + 3600)!.precipitationChance = chance })
    expect(result).toMatchObject({ status: 'available', preference })
    if (preference === 'indoor') expect(result.status === 'available' && result.reasons).toContain('precipitation')
  })
  it.each([
    [COLD_FEELS_LIKE_C - .0001, 'indoor'], [COLD_FEELS_LIKE_C, 'indoor'], [COLD_FEELS_LIKE_C + .0001, 'outdoor'],
    [HOT_FEELS_LIKE_C - .0001, 'outdoor'], [HOT_FEELS_LIKE_C, 'indoor'], [HOT_FEELS_LIKE_C + .0001, 'indoor'],
  ] as const)('handles inclusive apparent-temperature boundary %s', (value, preference) => {
    expect(outlook(data => { data.hourly.forEach(hour => { hour.feelsLikeC = value; hour.temperatureC = 20 }) })).toMatchObject({ status: 'available', preference })
  })
  it.each([56, 57, 66, 67, 71, 73, 75, 77, 85, 86, 95, 96, 99])('recognizes explicit wintry/thunderstorm code %i without numerical severity ranking', code => {
    const result = outlook(data => { data.hourly.find(hour => hour.time === weatherNow / 1000 + 7200)!.code = code })
    expect(result).toMatchObject({ status: 'available', preference: 'indoor' })
    expect(result.status === 'available' && result.reasons).toContain([95, 96, 99].includes(code) ? 'thunderstorm' : 'wintry')
  })
  it.each([45, 48, 51, 61, 80])('does not turn less-clear code %i into a positive outdoor suggestion', code => {
    expect(outlook(data => { data.hourly.forEach(hour => { hour.code = code }) })).toMatchObject({ status: 'available', preference: null })
  })
  it('uses precisely the displayed three-hour slice, excluding past/later adverse values', () => {
    const now = weatherNow + 25 * 60000, weather = recommendationWeather(now)
    const first = Math.ceil(now / 3600000) * 3600
    weather.hourly.forEach(hour => { if (hour.time < first || hour.time >= first + 10800) { hour.precipitationChance = 100; hour.feelsLikeC = -20; hour.code = 99 } })
    const result = recommendationForecast(weather, { now, timeZone: weather.timeZone })
    expect(result).toMatchObject({ status: 'available', preference: 'outdoor' })
    expect(result.status === 'available' && result.hours.map(hour => hour.time)).toEqual(summarizeForecast(weather.hourly, weather.timeZone, now / 1000).hourly.slice(0, 3).map(hour => hour.time))
  })
  it('disables preferences for incomplete, duplicate, unknown-code or missing-variable windows', () => {
    for (const change of [
      (data: ReturnType<typeof recommendationWeather>) => { data.hourly = data.hourly.filter(hour => hour.time !== weatherNow / 1000 + 3600) },
      (data: ReturnType<typeof recommendationWeather>) => { data.hourly.push({ ...data.hourly.find(hour => hour.time === weatherNow / 1000)! }) },
      (data: ReturnType<typeof recommendationWeather>) => { data.hourly.find(hour => hour.time === weatherNow / 1000)!.feelsLikeC = null },
      (data: ReturnType<typeof recommendationWeather>) => { delete data.hourly.find(hour => hour.time === weatherNow / 1000)!.feelsLikeC },
      (data: ReturnType<typeof recommendationWeather>) => { data.hourly.find(hour => hour.time === weatherNow / 1000)!.precipitationChance = null },
      (data: ReturnType<typeof recommendationWeather>) => { data.hourly.find(hour => hour.time === weatherNow / 1000)!.code = 999 },
      (data: ReturnType<typeof recommendationWeather>) => { data.hourly.find(hour => hour.time === weatherNow / 1000)!.windMs = null },
    ]) expect(outlook(change)).toMatchObject({ status: 'unavailable', reason: 'incomplete' })
  })
  it('disables preferences for failed, stale, future-clock, unavailable or wrong-zone data', () => {
    const data = recommendationWeather(weatherNow)
    for (const options of [{ now: weatherNow + 900000 }, { now: weatherNow, failed: true }, { now: weatherNow, stale: true }, { now: weatherNow - 60001 }]) {
      expect(recommendationForecast(data, { timeZone: data.timeZone, ...options })).toMatchObject({ status: 'unavailable' })
    }
    expect(recommendationForecast(data, { now: weatherNow, timeZone: 'America/Los_Angeles' })).toMatchObject({ status: 'unavailable', reason: 'time-zone' })
    expect(recommendationForecast(undefined, { now: weatherNow, timeZone: data.timeZone })).toMatchObject({ status: 'unavailable', reason: 'missing' })
    expect(outlook(value => { value.unavailable = ['forecast'] })).toMatchObject({ status: 'unavailable', reason: 'missing' })
    expect(outlook(value => { value.scope = 'current'; value.hourly = [] })).toMatchObject({ status: 'unavailable', reason: 'missing' })
  })
  it('can use complete forecast hours when an unrelated current/later section is partial', () => {
    expect(outlook(data => { data.current = null; data.unavailable = ['current']; data.partial = true; data.hourly.at(-1)!.precipitationChance = null }))
      .toMatchObject({ status: 'available', preference: 'outdoor' })
  })
  it.each([
    ['2026-03-08T06:25:00Z', 'America/New_York', [3, 4, 5]],
    ['2026-11-01T04:25:00Z', 'America/New_York', [1, 1, 2]],
    ['2026-12-22T07:25:00Z', 'America/Los_Angeles', [0, 1, 2]],
  ] as const)('keeps three distinct UTC instants across local boundaries: %s %s', (date, zone, expected) => {
    const now = Date.parse(date), data = recommendationWeather(now); data.timeZone = zone
    const result = recommendationForecast(data, { now, timeZone: zone })
    expect(result.status).toBe('available')
    if (result.status !== 'available') return
    const clock = new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', hourCycle: 'h23' })
    expect(result.hours.map(hour => Number(clock.format(hour.time * 1000)))).toEqual(expected)
    expect(new Set(result.hours.map(hour => hour.time)).size).toBe(3)
  })
})

describe('conservative venue settings and stable ordering', () => {
  it('keeps a museum/landmark overlay classifiable, treats a zoo as usually outdoor, and explains the same forecast facts per venue', () => {
    expect(attractionSetting(attractionFixture('museum', { categories: ['museums', 'landmarks'] }))).toBe('indoor')
    expect(attractionSetting(attractionFixture('zoo', { name: 'Fixture Zoo', categories: ['zoos'], sourceCategories: ['entertainment.zoo'] }))).toBe('outdoor')
    expect(attractionSetting(attractionFixture('mixed', { categories: ['zoos', 'museums'], sourceCategories: ['entertainment.zoo', 'entertainment.museum'] }))).toBe('unknown')
  })
  it('maps only ordinary source-category museums and parks to possible settings', () => {
    expect(attractionSetting(attractionFixture())).toBe('indoor')
    expect(attractionSetting(attractionFixture('park', { name: 'Fixture Park', categories: ['parks'], sourceCategories: ['leisure.park'] }))).toBe('outdoor')
    expect(attractionSetting(attractionFixture('unverified', { sourceCategories: ['unknown'] }))).toBe('unknown')
  })
  it.each(['William D. McDowell Observatory', 'Meadowlands Environment Center', 'Liberty State Park Interpretive Center', 'Fixture House & Garden', 'Fixture Open-Air Museum', 'Fixture Arts Centre', 'Fixture Nature Center'])('leaves uncertain venue %s unclassified', name => {
    expect(attractionSetting(attractionFixture('uncertain', { name }))).toBe('unknown')
  })
  it('leaves mixed category and contradictory source metadata unclassified', () => {
    for (const data of [attractionFixture('mixed', { sourceCategories: ['entertainment.museum', 'leisure.park'] }),
      attractionFixture('mixed', { sourceCategories: ['entertainment.museum', 'entertainment.planetarium'] }), attractionFixture('mixed', { categories: ['parks'], sourceCategories: ['leisure.park', 'entertainment.culture.gallery'] })]) {
      expect(attractionSetting(data)).toBe('unknown')
    }
  })
  it('promotes only matching real records, preserves every record and leaves input unchanged', () => {
    const park = attractionFixture('park', { name: 'Fixture Park', distanceMeters: 100, categories: ['parks'], sourceCategories: ['leisure.park'] })
    const museum = attractionFixture('museum', { distanceMeters: 2000 }), unknown = attractionFixture('unknown', { name: 'Fixture Observatory', distanceMeters: 500 })
    const input = [park, unknown, museum]
    expect(orderAttractions(input, 'indoor').map(place => place.id)).toEqual(['museum', 'park', 'unknown'])
    expect(orderAttractions(input, 'outdoor').map(place => place.id)).toEqual(['park', 'unknown', 'museum'])
    expect(orderAttractions(input, null).map(place => place.id)).toEqual(['park', 'unknown', 'museum'])
    expect(input).toEqual([park, unknown, museum])
  })
})
