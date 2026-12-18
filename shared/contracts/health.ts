import { z } from 'zod'

export const healthResponseSchema = z.object({
  status: z.literal('ok'),
  service: z.literal('city-weather-explorer'),
})

export type HealthResponse = z.infer<typeof healthResponseSchema>

export interface ApiErrorResponse {
  error: {
    code: 'NOT_FOUND' | 'METHOD_NOT_ALLOWED'
    message: string
  }
}
