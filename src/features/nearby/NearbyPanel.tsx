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
export function NearbyPanel({ selection, units, onSelect }: { selection: LocationResolveResponse; units: Units; onSelect: (selection: LocationResolveResponse) => void }) {
  const reference = useRef(selection), retryAt = useRef(0)
  const client = useQueryClient(), identity = weatherIdentity(selection)
  const query = useQuery({ queryKey: ['nearby', identity], staleTime: 3600000, gcTime: 3600000,
    retry: false, refetchOnMount: false, refetchOnWindowFocus: false, refetchOnReconnect: false,
    queryFn: async ({ signal }) => {
      await Promise.resolve(); signal.throwIfAborted()
      if (retryAt.current > Date.now()) throw new WeatherError('Please wait before retrying nearby cities.', 'RATE_LIMITED', retryAt.current)
      try {
        const result = await loadNearby(reference.current, signal); reference.current = result.selection
        retryAt.current = result.nearby.meta.retryAfterSeconds ? Date.now() + result.nearby.meta.retryAfterSeconds * 1000 : 0
        return result.nearby
      } catch (error) { if (error instanceof WeatherError) retryAt.current = error.retryAt; throw error }
    } })
  const until = retryAt.current
  const subscribe = useCallback((notify: () => void) => {
    if (until <= Date.now()) return () => {}
    const timer = setTimeout(notify, Math.min(2147483647, until - Date.now() + 10)); return () => clearTimeout(timer)
  }, [until])
  const limited = useSyncExternalStore(subscribe, useCallback(() => until > Date.now(), [until]), () => false)
  useEffect(() => () => {
    if (selection.location.kind === 'device') client.removeQueries({ queryKey: ['nearby', identity] })
  }, [client, identity, selection.location.kind])
  return <aside className={styles.panel} aria-labelledby="nearby-title">
    <div className={styles.heading}><h2 id="nearby-title" tabIndex={-1}>Nearby cities</h2>
      <button type="button" disabled={query.isFetching || limited} onClick={() => { if (!limited && !query.isFetching) void query.refetch({ cancelRefetch: false }) }}>{query.isFetching ? 'Finding cities…' : 'Refresh cities'}</button></div>
    <p>Up to five cities within {distanceLabel(48280.32, units)} of {selection.location.place.label}. Distances are approximate straight-line estimates.</p>
    {selection.location.kind === 'zip' && <p>Distances start at the ZIP area's representative point.</p>}
    <div aria-live="polite">{query.isPending && <p>Verifying nearby cities…</p>}
      {query.isError && <p role="alert">{query.data ? 'Refresh failed; showing the previous city list. ' : ''}{query.error.message}</p>}
      {query.data?.meta.coverageLimited && <p className={styles.note}>Results come from a bounded search and may omit nearby cities.{query.data.meta.partial ? ' Some candidates could not be checked.' : ''}</p>}
      {query.data && !query.data.cities.length && <p>No verified nearby cities were available in these results. Try another city or refresh later.</p>}</div>
    {query.data && <ul className={styles.list}>{query.data.cities.map(city => <CityCard key={city.selection.descriptor} city={city} units={units} onSelect={onSelect} />)}</ul>}
    <p className={styles.note}>Places by <a href="https://www.geoapify.com/" target="_blank" rel="noreferrer">Geoapify</a> · <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a>. Weather by <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">Open-Meteo</a> · <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>.</p>
  </aside>
}
