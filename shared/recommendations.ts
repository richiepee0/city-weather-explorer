import type { Attraction } from './contracts/attractions'
import type { WeatherData, WeatherHour } from './contracts/weather'
import { WEATHER_FRESH_MS, windLabel } from './weather'
import { compareText } from './attraction-identity'
import type { Units } from './weather'

export const COLD_FEELS_LIKE_C = (40 - 32) * 5 / 9
export const HOT_FEELS_LIKE_C = (90 - 32) * 5 / 9
const precipitationThreshold = 50
const stormCodes = new Set([95, 96, 99])
const wintryCodes = new Set([56, 57, 66, 67, 71, 73, 75, 77, 85, 86])
const knownCodes = new Set([0, 1, 2, 3, 45, 48, 51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 71, 73, 75, 77, 80, 81, 82, 85, 86, 95, 96, 99])
export type Setting = 'indoor' | 'outdoor' | 'unknown'
export const WINDY_MS = 10
export type ForecastReason = 'wind' | 'precipitation' | 'cold' | 'heat' | 'wintry' | 'thunderstorm' | 'moderate'
export type RecommendationForecast = { status: 'available'; preference: Exclude<Setting, 'unknown'> | null;
  hours: WeatherHour[]; timeZone: string; retrievedAt: string; reasons: ForecastReason[];
  peakPrecipitation: number; peakWindMs: number; minFeelsLikeC: number; maxFeelsLikeC: number } | {
  status: 'unavailable'; reason: 'loading' | 'failed' | 'stale' | 'missing' | 'incomplete' | 'time-zone'
}
export function recommendationForecast(data: WeatherData | undefined, options: {
  now: number; timeZone: string; loading?: boolean; failed?: boolean; stale?: boolean
}): RecommendationForecast {
  if (options.failed) return { status: 'unavailable', reason: 'failed' }
  if (!data) return { status: 'unavailable', reason: options.loading ? 'loading' : 'missing' }
  if (data.timeZone !== options.timeZone) return { status: 'unavailable', reason: 'time-zone' }
  const retrieved = Date.parse(data.retrievedAt)
  if (options.stale || !Number.isFinite(retrieved) || retrieved > options.now + 60000 || options.now - retrieved >= WEATHER_FRESH_MS) return { status: 'unavailable', reason: 'stale' }
  if (data.scope !== 'full' || data.unavailable.includes('forecast')) return { status: 'unavailable', reason: 'missing' }
  // Exactly the first three hourly instants displayed by the selected forecast.
  // Use UTC instants; local labels must not collapse repeated DST hours.
  const first = Math.ceil(retrieved / 3600000) * 3600
  const hours: WeatherHour[] = []
  for (let index = 0; index < 3; index++) {
    const matches = data.hourly.filter(hour => hour.time === first + index * 3600)
    if (matches.length !== 1) return { status: 'unavailable', reason: 'incomplete' }
    hours.push(matches[0])
  }
  if (hours.some(hour => hour.precipitationChance === null || hour.windMs === null || hour.feelsLikeC == null || hour.code === null || !knownCodes.has(hour.code))) return { status: 'unavailable', reason: 'incomplete' }
  const peakPrecipitation = Math.max(...hours.map(hour => hour.precipitationChance!))
  const peakWindMs = Math.max(...hours.map(hour => hour.windMs!))
  const minFeelsLikeC = Math.min(...hours.map(hour => hour.feelsLikeC!)), maxFeelsLikeC = Math.max(...hours.map(hour => hour.feelsLikeC!))
  const reasons: ForecastReason[] = []
  if (peakWindMs >= WINDY_MS) reasons.push('wind')
  if (peakPrecipitation >= precipitationThreshold) reasons.push('precipitation')
  if (minFeelsLikeC <= COLD_FEELS_LIKE_C) reasons.push('cold')
  if (maxFeelsLikeC >= HOT_FEELS_LIKE_C) reasons.push('heat')
  if (hours.some(hour => wintryCodes.has(hour.code!))) reasons.push('wintry')
  if (hours.some(hour => stormCodes.has(hour.code!))) reasons.push('thunderstorm')
  let preference: 'indoor' | 'outdoor' | null = reasons.length ? 'indoor' : null
  // An outdoor preference additionally requires clear/cloudy codes throughout;
  // fog, drizzle and other less-clear cases do not become a positive suggestion.
  if (!preference && hours.every(hour => hour.code !== null && hour.code >= 0 && hour.code <= 3)) {
    preference = 'outdoor'; reasons.push('moderate')
  }
  return { status: 'available', preference, hours, timeZone: data.timeZone, retrievedAt: data.retrievedAt,
    reasons, peakPrecipitation, peakWindMs, minFeelsLikeC, maxFeelsLikeC }
}

const uncertainNames = /\b(?:observator(?:y|ies)|planetarium|environment(?:al)?\s+cent(?:er|re)|interpretive\s+cent(?:er|re)|nature\s+cent(?:er|re)|visitor\s+cent(?:er|re)|arts?\s+cent(?:er|re)|open[ -]?air|garden|estate|village|battlefield|cemetery|conservatory|greenhouse|trail)\b/iu
export function attractionSetting(place: Attraction): Setting {
  // Names only exclude uncertain settings; they never positively establish one.
  // Positive mappings require the source category and a single app category.
  if (uncertainNames.test(place.name)) return 'unknown'
  const has = (root: string) => place.sourceCategories.some(category => category === root || category.startsWith(`${root}.`))
  const dining = place.categories.includes('restaurants') && has('catering.restaurant')
  const selfCare = place.categories.includes('nails') && has('service.beauty') || place.categories.includes('spas') && has('service.beauty.spa')
  if ((dining || selfCare) && !has('leisure') && !has('entertainment') && !has('natural')) return 'indoor'
  const museum = has('entertainment.museum'), park = has('leisure.park'), zoo = has('entertainment.zoo')
  if (museum && (park || zoo) || park && zoo) return 'unknown'
  if (museum && place.sourceCategories.some(category => /^(?:leisure\.|natural\.|camping\.|entertainment\.(?:planetarium|zoo|aquarium|theme_park|activity_park)(?:\.|$))/u.test(category))) return 'unknown'
  if (park && place.sourceCategories.some(category => category.startsWith('entertainment.'))) return 'unknown'
  if (place.categories.includes('museums') && museum && place.categories.every(category => ['museums', 'landmarks'].includes(category))) return 'indoor'
  if (place.categories.includes('parks') && park && place.categories.every(category => ['parks', 'landmarks'].includes(category))) return 'outdoor'
  if (place.categories.includes('zoos') && zoo && place.categories.every(category => ['zoos', 'landmarks'].includes(category))
    && !place.sourceCategories.some(category => /^(?:entertainment\.(?:aquarium|museum)|leisure\.)/u.test(category))) return 'outdoor'
  return 'unknown'
}
export function orderAttractions(places: Attraction[], preference: 'indoor' | 'outdoor' | null) {
  return [...places].sort((a, b) => {
    const priority = (place: Attraction) => preference && attractionSetting(place) === preference ? 0 : 1
    return priority(a) - priority(b) || a.distanceMeters - b.distanceMeters || compareText(a.id, b.id)
  })
}

export function forecastReasons(forecast: Extract<RecommendationForecast, { status: 'available' }>, units: Units) {
  const temperature = (value: number) => `${Math.round(units === 'imperial' ? value * 9 / 5 + 32 : value)}${units === 'imperial' ? '°F' : '°C'}`
  const low = temperature(forecast.minFeelsLikeC), high = temperature(forecast.maxFeelsLikeC)
  const feels = low === high ? low : `${low}–${high}`
  return forecast.reasons.map(reason => reason === 'wind' ? `wind up to ${windLabel(forecast.peakWindMs, units)}` : reason === 'precipitation' ? `rain or snow chance up to ${Math.round(forecast.peakPrecipitation)}%`
    : reason === 'cold' ? `feels like as low as ${temperature(forecast.minFeelsLikeC)}`
      : reason === 'heat' ? `feels like as high as ${temperature(forecast.maxFeelsLikeC)}`
        : reason === 'thunderstorm' ? 'thunderstorms forecast' : reason === 'wintry' ? 'snow or freezing precipitation forecast'
          : `rain/snow chance up to ${Math.round(forecast.peakPrecipitation)}%, wind ${windLabel(forecast.peakWindMs, units)}, feels like ${feels}`)
}
export function attractionExplanation(place: Attraction, forecast: RecommendationForecast, units: Units) {
  const setting = attractionSetting(place)
  if (forecast.status !== 'available') return 'Weather fit is unavailable until a complete, fresh forecast is ready. You can still check this place and its opening hours.'
  const context = forecastReasons(forecast, units).join('; ') || 'no clear indoor or outdoor weather preference'
  if (setting === 'unknown') return `Weather fit is unconfirmed: indoor/outdoor facilities aren’t verified. Next three forecast hours: ${context}. Check the venue before choosing.`
  const indoorVisit = place.categories.includes('nails') ? 'a manicure or pedicure' : place.categories.includes('spas') ? 'a spa visit' : place.categories.includes('restaurants') ? 'a restaurant meal' : 'a museum visit'
  const kind = place.categories.includes('zoos') ? 'zoo visit is usually outdoors' : setting === 'indoor' ? `${indoorVisit.replace(/^a /u, '')} is a possible indoor option` : 'park visit is usually outdoors'
  if (setting === forecast.preference) return `Why this fits: this ${kind}; ${context} in the next three forecast hours. Check opening hours and facilities before setting off.`
  if (setting === 'indoor' && forecast.preference === 'outdoor') return `Indoor alternative: ${indoorVisit} can still suit your plans. ${context} in the next three forecast hours. Confirm facilities, services and hours.`
  if (forecast.preference) return `Plan with care: this ${kind}; ${context} in the next three forecast hours. ${forecast.preference === 'indoor' ? 'An indoor option may be more comfortable.' : 'An outdoor option may suit the forecast better.'}`
  return `Consider this place: this ${kind}. Next three forecast hours: ${context}. Check local conditions and opening hours.`
}
