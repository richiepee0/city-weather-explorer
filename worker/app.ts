import type { ApiErrorResponse, HealthResponse } from '../shared/contracts'
import { handleLocations, type LocationEnv } from './routes/locations'
import { handleWeather, type WeatherEnv } from './routes/weather'
import { handleNearby, type NearbyEnv } from './routes/nearby'
import { handleAttractions, type AttractionsEnv } from './routes/attractions'

const apiHeaders = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
}

function jsonError(status: number, code: ApiErrorResponse['error']['code'], message: string) {
  const body: ApiErrorResponse = { error: { code, message } }
  return Response.json(body, { status, headers: apiHeaders })
}

export interface AssetService {
  fetch(request: Request): Promise<Response>
}

export async function handleRequest(request: Request, assets: AssetService, env: LocationEnv & WeatherEnv & NearbyEnv & AttractionsEnv = {}): Promise<Response> {
  const { pathname } = new URL(request.url)
  const isApiPath = pathname === '/api' || pathname.startsWith('/api/')

  if (!isApiPath) return assets.fetch(request)

  const locationResponse = await handleLocations(request, env)
  if (locationResponse) return locationResponse
  const weatherResponse = await handleWeather(request, env)
  if (weatherResponse) return weatherResponse
  const nearbyResponse = await handleNearby(request, env)
  if (nearbyResponse) return nearbyResponse
  const attractionsResponse = await handleAttractions(request, env)
  if (attractionsResponse) return attractionsResponse

  if (pathname !== '/api/health') {
    const response = jsonError(404, 'NOT_FOUND', 'This API route does not exist.')
    return request.method === 'HEAD'
      ? new Response(null, { status: response.status, headers: response.headers })
      : response
  }

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    const response = jsonError(405, 'METHOD_NOT_ALLOWED', 'Use GET or HEAD for this endpoint.')
    response.headers.set('Allow', 'GET, HEAD')
    return response
  }

  const body: HealthResponse = { status: 'ok', service: 'city-weather-explorer' }
  return new Response(request.method === 'HEAD' ? null : JSON.stringify(body), {
    status: 200,
    headers: apiHeaders,
  })
}

