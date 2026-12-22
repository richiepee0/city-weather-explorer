import type { LocationResolveResponse } from '../../shared/contracts/location'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEVICE_DEADLINE_MS, DEVICE_RESOLVE_MS, deviceCoordinates, resolveDeviceLocation } from '../../src/features/location/device-location'
import { resolvedFixture } from './weather-fixtures'

const point = { lat: 40.74, lon: -74.17 }
function position(extra: Partial<GeolocationPosition> = {}): GeolocationPosition {
  return { coords: { latitude: point.lat, longitude: point.lon, accuracy: 25, altitude: null, altitudeAccuracy: null,
    heading: null, speed: null, toJSON: () => ({}) }, timestamp: Date.now(), toJSON: () => ({}), ...extra }
}
function browser() {
  const get = vi.fn(), watch = vi.fn()
  vi.stubGlobal('window', { isSecureContext: true })
  vi.stubGlobal('navigator', { geolocation: { getCurrentPosition: get, watchPosition: watch } })
  return { get, watch }
}
function deviceResult() {
  const data: LocationResolveResponse = resolvedFixture(); data.location.kind = 'device'; data.location.place.coordinates = { ...point }
  return data
}
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-22T17:00:00Z')) })
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })
describe('one-time device coordinates', () => {
  it('acquires only latitude/longitude with no watch and no cached/high-accuracy request', async () => {
    const { get, watch } = browser()
    const result = deviceCoordinates(new AbortController().signal)
    expect(get).toHaveBeenCalledTimes(1)
    expect(get.mock.calls[0][2]).toEqual({ enableHighAccuracy: false, timeout: 10000, maximumAge: 0 })
    get.mock.calls[0][0](position())
    expect(await result).toEqual(point); expect(watch).not.toHaveBeenCalled(); expect(vi.getTimerCount()).toBe(0)
  })
  it.each([[1, /permission was denied or blocked/], [2, /could not determine/], [3, /timed out/]] as const)('sanitizes browser error %s and offers manual search', async (code, text) => {
    const { get } = browser(), result = deviceCoordinates(new AbortController().signal)
    const assertion = expect(result).rejects.toThrow(text)
    get.mock.calls[0][1]({ code, message: 'Do not expose private browser detail' })
    await assertion; expect(vi.getTimerCount()).toBe(0)
  })
  it.each(['unsupported', 'insecure', 'throws'] as const)('handles %s browsers without provider traffic', async mode => {
    const { get } = browser()
    if (mode === 'unsupported') vi.stubGlobal('navigator', {})
    if (mode === 'insecure') vi.stubGlobal('window', { isSecureContext: false })
    if (mode === 'throws') get.mockImplementation(() => { throw new Error('private browser error') })
    await expect(deviceCoordinates(new AbortController().signal)).rejects.toThrow(/search by city or ZIP/)
    if (mode !== 'throws') expect(get).not.toHaveBeenCalled()
  })
  it('bounds the whole permission/acquisition attempt and ignores late success', async () => {
    const { get } = browser(), result = deviceCoordinates(new AbortController().signal)
    const assertion = expect(result).rejects.toThrow(/Location request timed out/)
    await vi.advanceTimersByTimeAsync(DEVICE_DEADLINE_MS); await assertion
    get.mock.calls[0][0](position()); expect(vi.getTimerCount()).toBe(0)
  })
  it('rejects late success after suspended timers instead of treating it as a fresh attempt', async () => {
    const { get } = browser(), result = deviceCoordinates(new AbortController().signal)
    const assertion = expect(result).rejects.toThrow(/Location request timed out/)
    vi.setSystemTime(Date.now() + DEVICE_DEADLINE_MS + 1)
    get.mock.calls[0][0](position()); await assertion; expect(vi.getTimerCount()).toBe(0)
  })
  it('aborts an outstanding attempt and does not start an already-aborted attempt', async () => {
    const { get } = browser(), controller = new AbortController()
    const result = deviceCoordinates(controller.signal), assertion = expect(result).rejects.toMatchObject({ name: 'AbortError' })
    controller.abort(); await assertion; get.mock.calls[0][0](position())
    await expect(deviceCoordinates(controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(get).toHaveBeenCalledTimes(1); expect(vi.getTimerCount()).toBe(0)
  })
  it.each(['nan', 'range', 'stale', 'accuracy'] as const)('rejects unusable %s positions', async mode => {
    const { get } = browser(), base = position()
    const value = position({ timestamp: mode === 'stale' ? Date.now() - 60001 : Date.now(), coords: { ...base.coords,
      latitude: mode === 'nan' ? NaN : point.lat, longitude: mode === 'range' ? 181 : point.lon, accuracy: mode === 'accuracy' ? -1 : 25 } })
    const result = deviceCoordinates(new AbortController().signal), assertion = expect(result).rejects.toThrow(/usable current location/)
    get.mock.calls[0][0](value); await assertion
  })
})
describe('device selection boundary', () => {
  it('uses the existing POST endpoint and preserves the submitted point rather than a city centroid', async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json(deviceResult())); vi.stubGlobal('fetch', fetcher)
    expect((await resolveDeviceLocation(point, new AbortController().signal)).location.kind).toBe('device')
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(fetcher.mock.calls[0][0]).toBe('/api/locations/resolve')
    expect(fetcher.mock.calls[0][1]).toMatchObject({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ source: 'device', coordinates: point }) })
  })
  it.each(['city', 'centroid', 'malformed'] as const)('rejects an unexpected %s result without exposing returned data', async mode => {
    const data = deviceResult()
    if (mode === 'city') data.location.kind = 'city'
    if (mode === 'centroid') data.location.place.coordinates.lat += .01
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(mode === 'malformed' ? new Response('<html>private detail</html>') : Response.json(data)))
    await expect(resolveDeviceLocation(point, new AbortController().signal)).rejects.toThrow(/could not be confirmed/)
  })
  it.each([[422, /outside supported coverage/], [503, /not available in this environment/], [502, /could not be confirmed/]] as const)('handles HTTP %s without provider retries', async (status, message) => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ error: { message: 'private detail' } }, { status })); vi.stubGlobal('fetch', fetcher)
    await expect(resolveDeviceLocation(point, new AbortController().signal)).rejects.toThrow(message)
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it('retains bounded Retry-After guidance even when an error body is not JSON', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('limited', { status: 429, headers: { 'Retry-After': '120' } })))
    await expect(resolveDeviceLocation(point, new AbortController().signal)).rejects.toMatchObject({ retryAt: Date.now() + 120000 })
  })
  it('bounds stalled HTTP and distinguishes cancellation without retries', async () => {
    const fetcher = vi.fn().mockImplementation((_path, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
    })); vi.stubGlobal('fetch', fetcher)
    const result = resolveDeviceLocation(point, new AbortController().signal), assertion = expect(result).rejects.toThrow(/lookup timed out/)
    await vi.advanceTimersByTimeAsync(DEVICE_RESOLVE_MS); await assertion
    const controller = new AbortController(), cancelled = resolveDeviceLocation(point, controller.signal)
    const stopped = expect(cancelled).rejects.toMatchObject({ name: 'AbortError' }); controller.abort(); await stopped
    expect(fetcher).toHaveBeenCalledTimes(2); expect(vi.getTimerCount()).toBe(0)
  })
})
