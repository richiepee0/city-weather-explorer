import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { LocationResolveResponse } from '../../../shared/contracts/location'
import { WEATHER_FRESH_MS } from '../../../shared/weather'
import { loadWeather, WeatherError, weatherIdentity } from './api'

export function useWeather(selection: LocationResolveResponse, scope: 'full' | 'current' = 'full') {
  const [visible, setVisible] = useState(() => document.visibilityState !== 'hidden')
  const reference = useRef(selection)
  const cooldown = useRef<WeatherError | null>(null)
  const client = useQueryClient()
  const identity = weatherIdentity(selection)
  const query = useQuery({
    queryKey: ['weather', identity, scope],
    queryFn: async ({ signal }) => {
      if (cooldown.current && cooldown.current.retryAt > Date.now()) throw cooldown.current
      // Let a cancelled mount settle before spending a provider request. In
      // development StrictMode can unsubscribe/resubscribe in the same turn.
      await Promise.resolve()
      signal.throwIfAborted()
      try {
        const result = await loadWeather(reference.current, signal, scope)
        reference.current = result.selection
        cooldown.current = null
        return result.weather
      } catch (error) {
        if (error instanceof WeatherError) cooldown.current = error
        throw error
      }
    },
    enabled: visible,
    staleTime: WEATHER_FRESH_MS,
    gcTime: WEATHER_FRESH_MS,
    retry: false,
    refetchOnMount: true,
    refetchOnWindowFocus: () => !(cooldown.current && cooldown.current.retryAt > Date.now()),
    refetchOnReconnect: () => !(cooldown.current && cooldown.current.retryAt > Date.now()),
    refetchInterval: () => Math.max(WEATHER_FRESH_MS, (cooldown.current?.retryAt ?? 0) - Date.now()),
    refetchIntervalInBackground: false,
  })
  useEffect(() => {
    const change = () => setVisible(document.visibilityState !== 'hidden')
    document.addEventListener('visibilitychange', change)
    return () => document.removeEventListener('visibilitychange', change)
  }, [])
  const retryAt = query.error instanceof WeatherError ? query.error.retryAt : 0
  const subscribe = useCallback((notify: () => void) => {
    if (retryAt <= Date.now()) return () => {}
    const timer = setTimeout(notify, Math.min(2147483647, retryAt - Date.now() + 10))
    return () => clearTimeout(timer)
  }, [retryAt])
  const limited = useSyncExternalStore(subscribe, useCallback(() => retryAt > Date.now(), [retryAt]), () => false)
  useEffect(() => () => {
    if (selection.location.kind === 'device') client.removeQueries({ queryKey: ['weather', identity] })
  }, [client, identity, selection.location.kind])
  return { ...query, limited, refresh: () => {
    if (!query.isFetching && !limited) void query.refetch({ cancelRefetch: false })
  } }
}
