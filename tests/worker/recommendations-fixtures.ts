import { weatherFixture } from './weather-fixtures'
import { attractionsFixture, attractionFixture } from './attractions-fixtures'

export function recommendationWeather(now = Date.now()) {
  const weather = weatherFixture(now)
  weather.hourly = weather.hourly.map(hour => ({ ...hour, feelsLikeC: 15, precipitationChance: 10, code: 2 }))
  return weather
}
export function recommendationAttractions() {
  const data = attractionsFixture()
  data.places = [attractionFixture('near-park', { name: 'Fixture Park', categories: ['parks'], sourceCategories: ['leisure.park'], distanceMeters: 500 }),
    attractionFixture('far-museum', { name: 'Fixture Museum', distanceMeters: 2000 }),
    attractionFixture('observatory', { name: 'Fixture Observatory', distanceMeters: 1000 }),
    attractionFixture('landmark', { name: 'Fixture Landmark', categories: ['landmarks'], sourceCategories: ['tourism.sights'], distanceMeters: 1500 })]
  return data
}
