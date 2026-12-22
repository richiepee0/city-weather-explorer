import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react'
import { locationResolveResponseSchema, locationSearchResponseSchema, type LocationOrigin, type LocationResolveResponse } from '../../shared/contracts/location'
import { ServiceStatus } from '../components/ServiceStatus'
import { LocationDashboard } from '../features/weather/LocationDashboard'
import { deviceCoordinates, DeviceLocationError, resolveDeviceLocation } from '../features/location/device-location'
import styles from './App.module.css'

const features = [
  { number: '01', id: 'weather', title: 'Know the weather', description: 'Current conditions and forecasts for the places that matter to you.' },
  { number: '02', id: 'nearby', title: 'Look a little further', description: 'Compare nearby cities and find another destination for your day.' },
  { number: '03', id: 'explore', title: 'Make a plan', description: 'Discover museums, parks, and landmarks with the forecast in mind.' },
]

export default function App() {
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [options, setOptions] = useState<Array<{ reference: string; origin: LocationOrigin }>>([])
  const [selected, setSelected] = useState<LocationResolveResponse | null>(null)
  const [searched, setSearched] = useState(false)
  const [resolving, setResolving] = useState('')
  const [deviceStatus, setDeviceStatus] = useState<'locating' | 'resolving' | null>(null)
  const [deviceMessage, setDeviceMessage] = useState('')
  const [deviceRetryAt, setDeviceRetryAt] = useState(0)
  const devicePending = useRef(false)
  const deviceFocus = useRef<number | null>(null)
  const active = useRef<AbortController | null>(null)
  const generation = useRef(0)
  useEffect(() => () => { generation.current++; active.current?.abort() }, [])
  useEffect(() => {
    const requestGeneration = deviceFocus.current
    deviceFocus.current = null
    if (requestGeneration !== null && requestGeneration === generation.current && !active.current?.signal.aborted
      && selected?.location.kind === 'device') document.getElementById('weather-title')?.focus()
  }, [selected])
  const subscribe = useCallback((notify: () => void) => {
    if (deviceRetryAt <= Date.now()) return () => {}
    const timer = setTimeout(notify, deviceRetryAt - Date.now() + 10)
    return () => clearTimeout(timer)
  }, [deviceRetryAt])
  const deviceLimited = useSyncExternalStore(subscribe, useCallback(() => deviceRetryAt > Date.now(), [deviceRetryAt]), () => false)
  function cancelDeviceLocation(announce = true) {
    if (!devicePending.current && deviceFocus.current === null) return
    deviceFocus.current = null
    generation.current++; active.current?.abort(); devicePending.current = false; setDeviceStatus(null)
    setDeviceMessage(announce ? 'Location request cancelled. Dismiss any browser permission prompt that is still open. You can search by city or ZIP code.' : '')
  }
  async function handleDeviceLocation() {
    if (devicePending.current || deviceLimited || busy || resolving) return
    active.current?.abort(); const controller = new AbortController(); active.current = controller
    const requestGeneration = ++generation.current
    devicePending.current = true; setDeviceStatus('locating'); setDeviceMessage(''); setError(''); setOptions([]); setSearched(false)
    try {
      const coordinates = await deviceCoordinates(controller.signal)
      if (controller.signal.aborted || requestGeneration !== generation.current) return
      setDeviceStatus('resolving')
      const result = await resolveDeviceLocation(coordinates, controller.signal)
      if (controller.signal.aborted || requestGeneration !== generation.current) return
      deviceFocus.current = requestGeneration
      setSelected(result)
    } catch (cause) {
      if (!controller.signal.aborted && requestGeneration === generation.current) {
        setError(cause instanceof DeviceLocationError ? cause.message : 'Device location is unavailable. You can search by city or ZIP code instead.')
        if (cause instanceof DeviceLocationError && cause.retryAt) setDeviceRetryAt(cause.retryAt)
      }
    } finally {
      if (requestGeneration === generation.current) { devicePending.current = false; setDeviceStatus(null) }
    }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    cancelDeviceLocation(false); setDeviceMessage('')
    const value = query.trim()
    const type = /^\d+$/.test(value) ? 'zip' : 'city'
    if (type === 'zip' ? !/^\d{5}$/.test(value) : value.length < 2 || value.length > 100) {
      setError(type === 'zip' ? 'Enter a five-digit US ZIP code.' : 'Enter at least two letters for a city.')
      return
    }
    active.current?.abort(); const controller = new AbortController(); active.current = controller
    const requestGeneration = ++generation.current
    setBusy(true); setResolving(''); setError(''); setOptions([]); setSelected(null); setSearched(false)
    try {
      const response = await fetch('/api/locations/search', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type, query: value }),
        signal: controller.signal,
      })
      if (!response.ok) {
        const payload = await response.json().catch(() => null) as { error?: { message?: string } } | null
        throw new Error(response.status === 503 ? 'Live location search is not enabled in this environment yet.' : payload?.error?.message ?? 'Search failed. Please try again.')
      }
      const result = locationSearchResponseSchema.parse(await response.json())
      if (requestGeneration === generation.current) { setOptions(result.options); setSearched(true) }
    } catch (cause) {
      if (!controller.signal.aborted && requestGeneration === generation.current) setError(cause instanceof Error ? cause.message : 'Search failed. Please try again.')
    } finally { if (requestGeneration === generation.current) setBusy(false) }
  }
  async function selectLocation(reference: string) {
    cancelDeviceLocation(false); setDeviceMessage('')
    active.current?.abort(); const controller = new AbortController(); active.current = controller
    const requestGeneration = ++generation.current
    setResolving(reference); setError('')
    try {
      const response = await fetch('/api/locations/resolve', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: 'option', optionRef: reference }),
        signal: controller.signal,
      })
      if (!response.ok) throw new Error('Could not select that location. Please search again.')
      const result = locationResolveResponseSchema.parse(await response.json())
      if (requestGeneration === generation.current) { setSelected(result); setOptions([]) }
    } catch (cause) {
      if (!controller.signal.aborted && requestGeneration === generation.current) setError(cause instanceof Error ? cause.message : 'Could not select location.')
    } finally { if (requestGeneration === generation.current) setResolving('') }
  }
  return (
    <div className={styles.page}>
      <a className={styles.skipLink} href="#main">Skip to content</a>
      <header className={styles.header}>
        <a className={styles.brand} href="#main" aria-label="City Weather Explorer home">
          <span className={styles.brandMark} aria-hidden="true">↗</span>
          <span>City Weather<br /><strong>Explorer</strong></span>
        </a>
        <span className={styles.badge}>Preview</span>
      </header>

      <main id="main" tabIndex={-1}>
        <section className={`${styles.hero} ${selected ? styles.heroSelected : ''}`} aria-labelledby="hero-title">
          <p className={styles.eyebrow}>A little weather. A little wonder.</p>
          <h1 id="hero-title">Your city.{' '}<br /><span>Your day.</span></h1>
          <p className={styles.intro}>From checking the forecast to finding your next favorite place. A new way to explore is taking shape.</p>
          <form className={styles.searchForm} onSubmit={submit} aria-label="Find a US city or ZIP code">
            <label htmlFor="location-query">Find your city</label>
            <div className={styles.searchRow}>
              <input id="location-query" value={query} onChange={event => { cancelDeviceLocation(false); setQuery(event.target.value) }}
                placeholder="Newark, NJ or 07102" maxLength={100} autoComplete="off" />
              <button type="submit" disabled={busy || !!resolving}>{busy ? 'Searching…' : 'Search'}</button>
            </div>
            <p className={styles.searchHint}>Search by US city name or five-digit ZIP code.</p>
            <div className={styles.deviceControls}>
              <button type="button" aria-describedby="device-location-help" disabled={busy || !!resolving || !!deviceStatus || deviceLimited}
                onClick={() => void handleDeviceLocation()}>{deviceStatus === 'locating' ? 'Finding location…' : deviceStatus === 'resolving'
                  ? 'Confirming location…' : deviceLimited ? 'Location temporarily limited' : 'Use my location'}</button>
              {deviceStatus && <button type="button" onClick={() => cancelDeviceLocation()}>Cancel location request</button>}
            </div>
            <p id="device-location-help" className={styles.searchHint}>With your permission, use your device location once. Geoapify receives it for place searches and Open-Meteo for weather. This app keeps it only in memory for this visit.</p>
            <p className={styles.searchHint}>Location data by <a href="https://www.geoapify.com/" target="_blank" rel="noreferrer">Geoapify</a> · <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a>.</p>
          </form>
          <div className={styles.searchFeedback} aria-live="polite">
            {error && <p role="alert">{error}</p>}
            {deviceStatus && <p>{deviceStatus === 'locating' ? 'Allow location access in your browser to continue, or search by city or ZIP code.' : 'Confirming the place for your device location…'}</p>}
            {deviceMessage && <p>{deviceMessage}</p>}
            {busy && <p>Finding matching locations…</p>}
            {searched && !options.length && !selected && <p>No matching US locations found. Try another search.</p>}
            {options.length > 0 && <div className={styles.results}><h2>Choose a location</h2>
              <ul>{options.map(option => <li key={option.reference}><button type="button" disabled={!!resolving}
                onClick={() => void selectLocation(option.reference)}>{option.origin.place.label}
                {resolving === option.reference ? ' — Selecting…' : ' →'}</button></li>)}</ul></div>}
            {selected && <p className={styles.selectedLabel}>Selected: <strong>{selected.location.place.label}</strong></p>}
            {selected?.location.kind === 'device' && <p className={styles.searchHint}>Using your device location, which may be approximate. Search by city or ZIP code to choose another place.</p>}
          </div>
          <div className={styles.orbit} aria-hidden="true"><span /></div>
        </section>
        {selected && <LocationDashboard key={selected.descriptor} selection={selected} onSelect={value => {
          cancelDeviceLocation(false); setDeviceMessage(''); active.current?.abort(); generation.current++; setBusy(false); setResolving(''); setError(''); setOptions([]); setSelected(value)
          requestAnimationFrame(() => document.getElementById('weather-title')?.focus())
        }} />}

        {!selected && <section className={styles.features} aria-labelledby="features-title">
          <div className={styles.sectionHeading}>
            <h2 id="features-title">What’s coming</h2>
            <p>Weather and local discovery, together.</p>
          </div>
          <div className={styles.grid}>
            {features.map((feature) => (
              <article className={styles.feature} key={feature.id} id={feature.id}>
                <span className={styles.number}>{feature.number}</span>
                <h3>{feature.title}</h3>
                <p>{feature.description}</p>
              </article>
            ))}
          </div>
        </section>}
      </main>

      <footer className={styles.footer}>
        <ServiceStatus />
        <div className={styles.footerNote}><span>City Weather Explorer</span><span>US cities. No account needed.</span></div>
      </footer>
    </div>
  )
}

