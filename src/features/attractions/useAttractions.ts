import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { LocationResolveResponse } from '../../../shared/contracts/location'
import { WeatherError, weatherIdentity } from '../weather/api'
import { loadAttractions } from './api'
import type { AttractionCategory } from '../../../shared/contracts/attractions'

export function useAttractions(selection: LocationResolveResponse, category?: AttractionCategory) {
  const reference = useRef(selection), cooldown = useRef(0)
  const identity = weatherIdentity(selection), client = useQueryClient()
  const query = useQuery({ queryKey: ['attractions', identity, category ?? 'attractions'], staleTime: 3600000, gcTime: 3600000,
    retry: false, retryOnMount: false, refetchOnMount: false, refetchOnWindowFocus: false, refetchOnReconnect: false,
    queryFn: async ({ signal }) => {
      await Promise.resolve(); signal.throwIfAborted()
      if (cooldown.current > Date.now()) throw new WeatherError('Please wait before refreshing places.', 'RATE_LIMITED', cooldown.current)
      try {
        const result = await loadAttractions(reference.current, signal, category); reference.current = result.selection
        cooldown.current = result.attractions.meta.retryAfterSeconds ? Date.now() + result.attractions.meta.retryAfterSeconds * 1000 : 0
        return { ...result.attractions, selection: result.selection }
      } catch (error) { if (error instanceof WeatherError) cooldown.current = error.retryAt; throw error }
    } })
  const until = Math.max(query.error instanceof WeatherError ? query.error.retryAt : 0,
    query.data?.meta.retryAfterSeconds ? query.dataUpdatedAt + query.data.meta.retryAfterSeconds * 1000 : 0)
  const subscribe = useCallback((notify: () => void) => {
    if (until <= Date.now()) return () => {}
    const timer = setTimeout(notify, Math.min(2147483647, until - Date.now() + 10)); return () => clearTimeout(timer)
  }, [until])
  const limited = useSyncExternalStore(subscribe, useCallback(() => until > Date.now(), [until]), () => false)
  useEffect(() => () => {
    if (selection.location.kind === 'device') {
      client.removeQueries({ queryKey: ['attractions', identity] })
    }
  }, [client, identity, selection.location.kind])
  return { ...query, selection: query.data?.selection ?? selection, limited, refresh: () => { if (!limited && !query.isFetching) void query.refetch({ cancelRefetch: false }) } }
}
