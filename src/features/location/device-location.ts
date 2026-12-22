import { coordinatesSchema, locationResolveResponseSchema } from '../../../shared/contracts/location'

export const DEVICE_ACQUISITION_MS = 10000
export const DEVICE_DEADLINE_MS = 30000
export const DEVICE_RESOLVE_MS = 15000
const fallback = 'You can search by city or ZIP code instead.'
const cancelled = () => new DOMException('Location request cancelled.', 'AbortError')
export class DeviceLocationError extends Error {
  readonly retryAt: number
  constructor(message: string, retryAt = 0) { super(message); this.retryAt = retryAt }
}
const failed = (message: string) => new DeviceLocationError(`${message} ${fallback}`)

// Called only from an explicit visitor action. No permission query or watch is started.
export function deviceCoordinates(signal: AbortSignal): Promise<{ lat: number; lon: number }> {
  if (signal.aborted) return Promise.reject(cancelled())
  if (!window.isSecureContext) return Promise.reject(failed('Device location requires a secure connection.'))
  if (!navigator.geolocation) return Promise.reject(failed('This browser does not support device location.'))
  return new Promise((resolve, reject) => {
    let settled = false
    const started = Date.now()
    const finish = (value?: { lat: number; lon: number }, error?: Error) => {
      if (settled) return
      if (!error && Date.now() - started >= DEVICE_DEADLINE_MS) error = failed('Location request timed out. Please try again.')
      settled = true; clearTimeout(timer); signal.removeEventListener('abort', abort)
      if (error) reject(error); else resolve(value!)
    }
    const abort = () => finish(undefined, cancelled())
    // Native timeout excludes time spent choosing permission. Bound the whole UI
    // attempt too; cancellation ignores late callbacks but cannot dismiss its prompt.
    const timer = setTimeout(() => finish(undefined, failed('Location request timed out. Please try again.')), DEVICE_DEADLINE_MS)
    signal.addEventListener('abort', abort, { once: true })
    try {
      navigator.geolocation.getCurrentPosition(position => {
        if (settled) return
        const point = coordinatesSchema.safeParse({ lat: position.coords.latitude, lon: position.coords.longitude })
        if (!point.success || !Number.isFinite(position.timestamp) || Math.abs(Date.now() - position.timestamp) > 60000
          || !Number.isFinite(position.coords.accuracy) || position.coords.accuracy < 0) {
          finish(undefined, failed('Your device did not return a usable current location.')); return
        }
        finish(point.data)
      }, error => {
        const message = error.code === 1 ? 'Location permission was denied or blocked. You can allow it in your browser settings.'
          : error.code === 3 ? 'Finding your location timed out. Please try again.' : 'Your device could not determine its location.'
        finish(undefined, failed(message))
      }, { enableHighAccuracy: false, timeout: DEVICE_ACQUISITION_MS, maximumAge: 0 })
    } catch { finish(undefined, failed('Your browser could not access device location.')) }
  })
}

export async function resolveDeviceLocation(coordinates: { lat: number; lon: number }, signal: AbortSignal) {
  if (signal.aborted) throw cancelled()
  const point = coordinatesSchema.safeParse(coordinates)
  if (!point.success) throw failed('Your device did not return a usable current location.')
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal.addEventListener('abort', abort, { once: true })
  let timedOut = false
  const timer = setTimeout(() => { timedOut = true; controller.abort() }, DEVICE_RESOLVE_MS)
  try {
    const response = await fetch('/api/locations/resolve', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: 'device', coordinates: point.data }), signal: controller.signal })
    const payload: unknown = await response.json().catch(() => null)
    if (controller.signal.aborted) throw cancelled()
    if (!response.ok) {
      if (response.status === 422) throw failed('That location is outside supported coverage. Choose a location in the 50 US states or Washington, DC.')
      if (response.status === 429) {
        const data = payload as { error?: { retryAfterSeconds?: unknown } } | null
        const raw = data?.error?.retryAfterSeconds ?? response.headers.get('Retry-After') ?? 60
        const seconds = Number(raw)
        throw new DeviceLocationError(`Location requests are temporarily limited. Please wait before trying again. ${fallback}`,
          Date.now() + (Number.isFinite(seconds) ? Math.min(86400, Math.max(1, seconds)) : 60) * 1000)
      }
      if (response.status === 503) throw failed('Device location lookup is not available in this environment right now.')
      throw failed('Your location could not be confirmed right now. Please try again.')
    }
    const parsed = locationResolveResponseSchema.safeParse(payload)
    if (!parsed.success || parsed.data.location.kind !== 'device'
      || parsed.data.location.place.coordinates.lat !== point.data.lat || parsed.data.location.place.coordinates.lon !== point.data.lon) {
      throw failed('Your location could not be confirmed. Please try again.')
    }
    return parsed.data
  } catch (error) {
    if (signal.aborted) throw cancelled()
    if (timedOut) throw failed('Location lookup timed out. Please try again.')
    if (error instanceof DeviceLocationError) throw error
    throw failed('Your location could not be confirmed right now. Please try again.')
  } finally { clearTimeout(timer); signal.removeEventListener('abort', abort) }
}
