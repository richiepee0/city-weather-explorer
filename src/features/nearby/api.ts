import { nearbyResponseSchema } from '../../../shared/contracts/nearby'
import { locationResolveResponseSchema, type LocationResolveResponse } from '../../../shared/contracts/location'
import { post, WeatherError, weatherIdentity } from '../weather/api'

export async function loadNearby(selection: LocationResolveResponse, signal: AbortSignal) {
  let current = selection
  const request = () => post('/api/nearby-cities', { descriptor: current.descriptor }, signal)
  let payload: unknown
  try { payload = await request() }
  catch (error) {
    if (!(error instanceof WeatherError) || error.code !== 'LOCATION_EXPIRED') throw error
    current = locationResolveResponseSchema.parse(await post('/api/locations/resolve', { source: 'renewal', descriptor: current.descriptor }, signal))
    if (weatherIdentity(current) !== weatherIdentity(selection)) throw new WeatherError('The location changed. Please search again.', 'LOCATION_RENEWAL_FAILED')
    payload = await request()
  }
  try { return { nearby: nearbyResponseSchema.parse(payload), selection: current } }
  catch { throw new WeatherError('Nearby-city data could not be read. Please retry.', 'PROVIDER_INVALID_RESPONSE') }
}
