import { healthResponseSchema } from '../../../shared/contracts'

export async function getServiceHealth(signal: AbortSignal) {
  const response = await fetch(new URL('/api/health', window.location.origin), {
    signal,
    cache: 'no-store',
  })

  if (!response.ok) throw new Error('The service could not be reached. Please try again.')

  const payload: unknown = await response.json().catch((error: unknown) => {
    if (signal.aborted) throw error
    return null
  })
  const result = healthResponseSchema.safeParse(payload)
  if (!result.success) {
    throw new Error('We could not confirm service availability. Please try again.')
  }

  return result.data
}
