import { Component, lazy, Suspense, useCallback, useRef, useState, type ReactNode } from 'react'
import { useIsFetching } from '@tanstack/react-query'
import type { LocationResolveResponse } from '../../../shared/contracts/location'
import type { Units } from '../../../shared/weather'
import { WeatherView } from './WeatherPanel'
import { useWeather } from './useWeather'
import { weatherIdentity } from './api'
import styles from './LocationDashboard.module.css'

const NearbyPanel = lazy(() => import('../nearby/NearbyPanel').then(module => ({ default: module.NearbyPanel })))
const AttractionsPanel = lazy(() => import('../attractions/AttractionsPanel').then(module => ({ default: module.AttractionsPanel })))

class DiscoveryBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    return this.state.failed ? <p role="alert">This section could not open. Your weather is still available. Reload the page to try again.</p> : this.props.children
  }
}

export function LocationDashboard({ selection, onSelect }: { selection: LocationResolveResponse; onSelect: (selection: LocationResolveResponse) => void }) {
  // One query owner drives both the displayed forecast and local suggestions.
  const weather = useWeather(selection)
  const [discovery, setDiscovery] = useState<'attractions' | 'nearby' | null>('attractions')
  const requestedFocus = useRef<typeof discovery>(null)
  const attractionsFetching = useIsFetching({ queryKey: ['attractions', weatherIdentity(selection)] })
  const keepAttractions = discovery === 'attractions' || (discovery === 'nearby' && attractionsFetching > 0)
  const focusPanel = useCallback((panel: 'attractions' | 'nearby') => {
    if (requestedFocus.current !== panel || document.activeElement?.id !== `${panel}-toggle`) return
    requestedFocus.current = null
    document.getElementById(panel === 'attractions' ? 'attractions-title' : 'nearby-title')?.focus()
  }, [])
  const attractionsReady = useCallback(() => focusPanel('attractions'), [focusPanel])
  const nearbyReady = useCallback(() => focusPanel('nearby'), [focusPanel])
  const [units, setUnits] = useState<Units>(() => {
    try { return localStorage.getItem('cwe.units') === 'metric' ? 'metric' : 'imperial' } catch { return 'imperial' }
  })
  const changeUnits = (value: Units) => {
    setUnits(value)
    try { localStorage.setItem('cwe.units', value) } catch { /* Session preference still works. */ }
  }
  return <div className={styles.dashboard}>
    <div className={styles.choices} role="group" aria-label="Plan your visit">
      <button id="attractions-toggle" type="button" aria-expanded={discovery === 'attractions'} aria-controls="attractions-discovery"
        onClick={() => { requestedFocus.current = 'attractions'; setDiscovery(current => current === 'attractions' ? null : 'attractions') }}>Things to do</button>
      <button id="nearby-toggle" type="button" aria-expanded={discovery === 'nearby'} aria-controls="nearby-discovery"
        onClick={() => { requestedFocus.current = 'nearby'; setDiscovery(current => current === 'nearby' ? null : 'nearby') }}>Nearby cities</button>
      <button type="button" onClick={() => { requestedFocus.current = null; setDiscovery(null); document.getElementById('weather-title')?.focus() }}>Weather</button>
    </div>
    <div className={styles.weather}><WeatherView selection={selection} units={units} onUnitsChange={changeUnits} weather={weather} /></div>
    <div id="attractions-discovery" hidden={discovery !== 'attractions'}>
      {keepAttractions && <DiscoveryBoundary><Suspense fallback={<p role="status">Opening things to do…</p>}>
        <AttractionsPanel key={selection.descriptor} selection={selection} units={units} forecast={weather.data}
          forecastFailed={weather.isError} forecastStale={weather.isStale} forecastLoading={weather.isPending} onReady={attractionsReady} />
      </Suspense></DiscoveryBoundary>}
    </div>
    <div id="nearby-discovery" hidden={discovery !== 'nearby'}>
      {discovery === 'nearby' && attractionsFetching > 0 && <p role="status">Nearby cities will load when your place search finishes.</p>}
      {discovery === 'nearby' && !attractionsFetching && <DiscoveryBoundary><Suspense fallback={<p role="status">Opening nearby cities…</p>}>
        <NearbyPanel key={selection.descriptor} selection={selection} units={units} onSelect={onSelect} onReady={nearbyReady} />
      </Suspense></DiscoveryBoundary>}
    </div>
  </div>
}
