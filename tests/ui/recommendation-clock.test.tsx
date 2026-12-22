import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useForecastTime } from '../../src/features/attractions/useForecastTime'
import { recommendationForecast } from '../../shared/recommendations'
import { recommendationWeather } from '../worker/recommendations-fixtures'

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-21T14:00:00Z')) })
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers() })
describe('recommendation age and visibility clock', () => {
  it('expires advice at fifteen minutes and immediately checks age when returning from a hidden page', async () => {
    const forecast = recommendationWeather(Date.now())
    let visible = true
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visible ? 'visible' : 'hidden')
    const { result } = renderHook(() => useForecastTime(forecast.retrievedAt))
    await act(async () => { await vi.advanceTimersByTimeAsync(899999) })
    expect(recommendationForecast(forecast, { now: result.current, timeZone: forecast.timeZone }).status).toBe('available')
    await act(async () => { await vi.advanceTimersByTimeAsync(2) })
    expect(recommendationForecast(forecast, { now: result.current, timeZone: forecast.timeZone }).status).toBe('unavailable')
    act(() => { visible = false; document.dispatchEvent(new Event('visibilitychange')) })
    const before = result.current
    await act(async () => { await vi.advanceTimersByTimeAsync(3600000) })
    expect(result.current).toBe(before)
    act(() => { visible = true; document.dispatchEvent(new Event('visibilitychange')) })
    expect(result.current).toBe(Date.now())
  })
})
