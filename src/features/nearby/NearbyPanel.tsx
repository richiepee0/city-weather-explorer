import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { LocationResolveResponse } from '../../../shared/contracts/location'
import type { NearbyResponse } from '../../../shared/contracts/nearby'
import { conditionName, temperatureLabel, type Units } from '../../../shared/weather'
import { distanceLabel } from '../../../shared/distance'
import { useWeather } from '../weather/useWeather'
import { WeatherError, weatherIdentity } from '../weather/api'
import { loadNearby } from './api'
import styles from './NearbyPanel.module.css'

type NearbyData = NearbyResponse & { retainedFrom?: string }
function incompleteMessage(data: NearbyResponse) {
  const reasons = data.meta.reasons
  if (reasons.includes('rate_limited')) return 'Nearby-city searches are temporarily limited. Please wait before refreshing.'
  if (reasons.includes('deadline')) return 'Nearby-city discovery did not finish in time. Refresh cities to try again.'
  if (reasons.includes('provider_failure')) return 'The nearby-city service could not finish checking results. Please try again later.'
  return 'We could not finish verifying nearby cities in this limited search. Refresh cities to try again.'
}

function CityCard({ city, units, onSelect }: { city: NearbyResponse['cities'][number]; units: Units; onSelect: (selection: LocationResolveResponse) => void }) {
  const weather = useWeather(city.selection, 'current')
  const data = weather.data
  const clock = new Intl.DateTimeFormat('en-US', { timeZone: city.selection.location.place.timeZone, hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })
  return <li className={styles.card}>
    <h3>{city.selection.location.place.label}</h3>
    <p>{distanceLabel(city.distanceMeters, units)} straight-line</p>
    <div aria-live="polite" aria-busy={weather.isFetching}>
      {!data && weather.isPending && <p>Loading weather…</p>}
      {data && <><strong className={styles.temperature}>{temperatureLabel(data.current?.temperatureC ?? null, units)}</strong>
        <p>{conditionName(data.current?.code ?? null)}</p>
        <p className={styles.time}>{data.current ? <>Conditions <time dateTime={new Date(data.current.time * 1000).toISOString()}>{clock.format(data.current.time * 1000)}</time>. </> : 'Current weather unavailable. '}
          Retrieved <time dateTime={data.retrievedAt}>{clock.format(new Date(data.retrievedAt))}</time>.</p></>}
      {weather.isError && <p role="status">{data ? 'Refresh failed; showing previously retrieved weather. ' : 'Weather unavailable. '}{weather.error.message}</p>}
      {data && weather.isStale && !weather.isFetching && !weather.isError && <p>Weather is over 15 minutes old.</p>}
    </div>
    <div className={styles.actions}><button type="button" onClick={() => onSelect(city.selection)}>Explore {city.selection.location.place.city}</button>
      <button type="button" aria-label={`${weather.isFetching ? 'Updating' : 'Refresh card'} for ${city.selection.location.place.label}`}
        onClick={weather.refresh} disabled={weather.isFetching || weather.limited}>{weather.isFetching ? 'Updating…' : 'Refresh card'}</button></div>
  </li>
}
export function NearbyPanel({ selection, units, onSelect, onReady }: { selection: LocationResolveResponse; units: Units; onSelect: (selection: LocationResolveResponse) => void; onReady?: () => void }) {
  useEffect(() => onReady?.(), [onReady])
  const reference = useRef(selection), retryAt = useRef(0)
  const client = useQueryClient(), identity = weatherIdentity(selection)
  const query = useQuery({ queryKey: ['nearby', identity], staleTime: 3600000, gcTime: 3600000,
    retry: false, retryOnMount: false, refetchOnMount: false, refetchOnWindowFocus: false, refetchOnReconnect: false,
    queryFn: async ({ signal }): Promise<NearbyData> => {
      await Promise.resolve(); signal.throwIfAborted()
      if (retryAt.current > Date.now()) throw new WeatherError('Please wait before retrying nearby cities.', 'RATE_LIMITED', retryAt.current)
      try {
        const result = await loadNearby(reference.current, signal); reference.current = result.selection
        retryAt.current = result.nearby.meta.retryAfterSeconds ? Date.now() + result.nearby.meta.retryAfterSeconds * 1000 : 0
        const previous = client.getQueryData<NearbyData>(['nearby', identity])
        if (result.nearby.meta.partial && !result.nearby.cities.length && previous?.cities.length) {
          return { ...result.nearby, cities: previous.cities, retainedFrom: previous.retainedFrom ?? previous.meta.retrievedAt }
        }
        return result.nearby
      } catch (error) { if (error instanceof WeatherError) retryAt.current = error.retryAt; throw error }
    } })
  const until = Math.max(query.error instanceof WeatherError ? query.error.retryAt : 0,
    query.data?.meta.retryAfterSeconds ? query.dataUpdatedAt + query.data.meta.retryAfterSeconds * 1000 : 0)
  const subscribe = useCallback((notify: () => void) => {
    if (until <= Date.now()) return () => {}
    const timer = setTimeout(notify, Math.min(2147483647, until - Date.now() + 10)); return () => clearTimeout(timer)
  }, [until])
  const limited = useSyncExternalStore(subscribe, useCallback(() => until > Date.now(), [until]), () => false)
  const clock = new Intl.DateTimeFormat('en-US', { timeZone: selection.location.place.timeZone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })
  useEffect(() => () => {
    if (selection.location.kind === 'device') client.removeQueries({ queryKey: ['nearby', identity] })
  }, [client, identity, selection.location.kind])
  return <aside className={styles.panel} aria-labelledby="nearby-title">
    <div className={styles.heading}><h2 id="nearby-title" tabIndex={-1}>Nearby cities</h2>
      <button type="button" disabled={query.isFetching || limited} onClick={() => { if (!limited && !query.isFetching) void query.refetch({ cancelRefetch: false }) }}>{query.isFetching ? 'Finding cities…' : 'Refresh cities'}</button></div>
    <p>Up to five cities within {distanceLabel(48280.32, units)} of {selection.location.place.label}. Distances are approximate straight-line estimates.</p>
    {selection.location.kind === 'zip' && <p>Distances start at the ZIP area's representative point.</p>}
    <div aria-live="polite">{query.isPending && <p>Verifying nearby cities…</p>}
      {query.isFetching && !query.isPending && <p>Updating nearby cities…</p>}
      {query.isError && <p role="alert">{query.data ? 'Refresh failed; showing the previous city list. ' : ''}{query.error.message}</p>}
      {query.data?.meta.coverageLimited && <p className={styles.note}>Results come from a bounded search and may omit nearby cities.{query.data.meta.partial ? ' Some candidates could not be checked.' : ''}</p>}
      {query.data && !query.isFetching && (!query.data.cities.length || query.data.retainedFrom) && <p>{query.data.meta.partial
        ? incompleteMessage(query.data) : 'No verified nearby cities were available in these results. Try another city or refresh later.'}</p>}
      {query.data?.retainedFrom && <p>Showing previously verified cities from <time dateTime={query.data.retainedFrom}>{clock.format(new Date(query.data.retainedFrom))}</time>. Weather on each card updates separately.</p>}</div>
    {query.data && <ul className={styles.list}>{query.data.cities.map(city => <CityCard key={city.selection.descriptor} city={city} units={units} onSelect={onSelect} />)}</ul>}
    <p className={styles.note}>Places by <a href="https://www.geoapify.com/" target="_blank" rel="noreferrer">Geoapify</a> · <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a>. Weather by <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">Open-Meteo</a> · <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>.</p>
  </aside>
}
