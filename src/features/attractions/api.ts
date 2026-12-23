import { uniqueAttractions } from '../../../shared/attraction-identity'
import { attractionsResponseSchema, attractionPhotoResponseSchema, type AttractionCategory } from '../../../shared/contracts/attractions'
import { locationResolveResponseSchema, type LocationResolveResponse } from '../../../shared/contracts/location'
import { post, WeatherError, weatherIdentity } from '../weather/api'

export async function loadAttractions(selection: LocationResolveResponse, signal: AbortSignal, category?: AttractionCategory) {
  let current = selection
  const request = () => post('/api/attractions', { descriptor: current.descriptor, ...(category ? { category } : {}) }, signal, 'Places could not be loaded. Please retry.')
  let payload: unknown
  try { payload = await request() }
  catch (error) {
    if (!(error instanceof WeatherError) || error.code !== 'LOCATION_EXPIRED') throw error
    current = locationResolveResponseSchema.parse(await post('/api/locations/resolve', { source: 'renewal', descriptor: current.descriptor }, signal, 'The location could not be renewed. Please search again.'))
    if (weatherIdentity(current) !== weatherIdentity(selection)) throw new WeatherError('The location changed. Please search again.', 'LOCATION_RENEWAL_FAILED')
    payload = await request()
  }
  try {
    const attractions = attractionsResponseSchema.parse(payload)
    const unique = uniqueAttractions(attractions.places)
    return { attractions: { ...attractions, places: unique.places, meta: unique.conflict ? { ...attractions.meta, partial: true,
      reasons: [...new Set([...attractions.meta.reasons, 'invalid_items' as const])] } : attractions.meta }, selection: current }
  }
  catch { throw new WeatherError('Place data could not be read. Please retry.', 'PROVIDER_INVALID_RESPONSE') }
}
let photoTail: Promise<unknown> = Promise.resolve()
let photoRetryAt = 0
export function loadVenuePhoto(selection: LocationResolveResponse, placeId: string, signal: AbortSignal) {
  const task = photoTail.catch(() => {}).then(async () => {
    signal.throwIfAborted()
    if (Date.now() < photoRetryAt) throw new WeatherError('Photo lookup is temporarily limited.', 'RATE_LIMITED', photoRetryAt)
    let current = selection
    const request = () => post('/api/attractions/photo', { descriptor: current.descriptor, placeId }, signal, 'Photo lookup is unavailable.')
    try {
      let payload: unknown
      try { payload = await request() }
      catch (error) {
        if (!(error instanceof WeatherError) || error.code !== 'LOCATION_EXPIRED') throw error
        current = locationResolveResponseSchema.parse(await post('/api/locations/resolve', { source: 'renewal', descriptor: current.descriptor }, signal))
        if (weatherIdentity(current) !== weatherIdentity(selection)) throw new WeatherError('Select the location again.', 'LOCATION_RENEWAL_FAILED')
        payload = await request()
      }
      const result = attractionPhotoResponseSchema.parse(payload)
      if (result.placeId !== placeId) throw new WeatherError('Venue photo could not be matched.', 'PROVIDER_INVALID_RESPONSE')
      return result.photo
    } catch (error) {
      if (error instanceof WeatherError && error.code === 'RATE_LIMITED') photoRetryAt = Math.max(photoRetryAt, error.retryAt)
      throw error
    }
  })
  photoTail = task.catch(() => {})
  return task
}
