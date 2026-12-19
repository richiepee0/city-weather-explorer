import { z } from 'zod'

export const healthResponseSchema = z.object({
  status: z.literal('ok'),
  service: z.literal('city-weather-explorer'),
})

export type HealthResponse = z.infer<typeof healthResponseSchema>

export interface ApiErrorResponse {
  error: {
    code: 'NOT_FOUND' | 'METHOD_NOT_ALLOWED' | 'INVALID_INPUT' | 'UNSUPPORTED_MEDIA_TYPE'
      | 'PAYLOAD_TOO_LARGE' | 'REQUEST_TIMEOUT' | 'ORIGIN_NOT_ALLOWED' | 'SERVICE_UNAVAILABLE'
      | 'RATE_LIMITED' | 'PROVIDER_UNAVAILABLE' | 'PROVIDER_TIMEOUT' | 'PROVIDER_INVALID_RESPONSE'
      | 'UNSUPPORTED_LOCATION' | 'INVALID_LOCATION_REFERENCE' | 'LOCATION_EXPIRED' | 'LOCATION_RENEWAL_FAILED'
    message: string
    requestId?: string
    retryAfterSeconds?: number
  }
}
