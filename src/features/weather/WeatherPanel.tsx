import { useMemo, useState } from 'react'
import type { LocationResolveResponse } from '../../../shared/contracts/location'
import { conditionName, summarizeForecast, temperatureLabel, windLabel, type Units } from '../../../shared/weather'
import { useWeather } from './useWeather'
import styles from './WeatherPanel.module.css'

function readUnits(): Units {
  try { return localStorage.getItem('cwe.units') === 'metric' ? 'metric' : 'imperial' } catch { return 'imperial' }
}
type WeatherPanelProps = { selection: LocationResolveResponse; units?: Units; onUnitsChange?: (units: Units) => void }
export function WeatherPanel(props: WeatherPanelProps) {
  const weather = useWeather(props.selection)
  return <WeatherView {...props} weather={weather} />
}
export function WeatherView({ selection, units: sharedUnits, onUnitsChange, weather }: WeatherPanelProps & { weather: ReturnType<typeof useWeather> }) {
  const [dailyOpen, setDailyOpen] = useState(false)
  const [localUnits, setUnits] = useState<Units>(readUnits)
  const units = sharedUnits ?? localUnits
  const data = weather.data
  const zone = selection.location.place.timeZone
  const clock = useMemo(() => new Intl.DateTimeFormat('en-US', { timeZone: zone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }), [zone])
  const hourClock = useMemo(() => new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', timeZoneName: 'short' }), [zone])
  const dayClock = useMemo(() => new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'short', month: 'short', day: 'numeric' }), [zone])
  const forecast = useMemo(() => data ? summarizeForecast(data.hourly, zone, Date.parse(data.retrievedAt) / 1000) : null, [data, zone])
  const changeUnits = (value: Units) => {
    if (onUnitsChange) { onUnitsChange(value); return }
    setUnits(value)
    try { localStorage.setItem('cwe.units', value) } catch { /* Session preference still works. */ }
  }
  return <section className={styles.panel} aria-labelledby="weather-title" aria-busy={weather.isFetching}>
    <div className={styles.heading}>
      <div><p className={styles.eyebrow}>Your forecast</p><h2 id="weather-title" tabIndex={-1}>Weather in {selection.location.place.label}</h2></div>
      <div className={styles.controls}>
        <div role="group" aria-label="Weather units" className={styles.units}>
          <button type="button" aria-pressed={units === 'imperial'} onClick={() => changeUnits('imperial')}>°F</button>
          <button type="button" aria-pressed={units === 'metric'} onClick={() => changeUnits('metric')}>°C</button>
        </div>
        <button type="button" className={styles.refresh} onClick={weather.refresh} disabled={weather.isFetching || weather.limited}>
          {weather.isFetching ? 'Refreshing…' : data ? 'Refresh weather' : 'Retry weather'}</button>
      </div>
    </div>
    <div aria-live="polite">
      {!data && weather.isPending && <p className={styles.status}>Loading current weather and forecasts…</p>}
      {weather.isError && <p role="alert" className={styles.warning}>
        {data ? 'Weather refresh failed. Showing previously retrieved weather. ' : ''}
        {weather.error instanceof Error ? weather.error.message : 'Weather is temporarily unavailable.'}
        {weather.limited && ' Please wait for the indicated request limit to clear.'}</p>}
      {data?.partial && <p className={styles.warning}>Some weather information is unavailable. Available sections are shown below.</p>}
      {data && weather.isStale && !weather.isFetching && !weather.isError && <p className={styles.warning}>This weather is over 15 minutes old. Refresh for an update.</p>}
    </div>
    {data && <>
      <div className={styles.current}>
        <div><h3>Current conditions</h3><p className={styles.temperature} data-unavailable={data.current?.temperatureC == null}>{temperatureLabel(data.current?.temperatureC ?? null, units)}</p>
          <p className={styles.condition}>{conditionName(data.current?.code ?? null)}</p></div>
        <dl className={styles.measurements}>
          <div><dt>Feels like</dt><dd>{temperatureLabel(data.current?.feelsLikeC ?? null, units)}</dd></div>
          <div><dt>Humidity</dt><dd>{data.current?.humidity == null ? 'Unavailable' : `${Math.round(data.current.humidity)}%`}</dd></div>
          <div><dt>Wind</dt><dd>{windLabel(data.current?.windMs ?? null, units)}</dd></div>
        </dl>
      </div>
      <p className={styles.timestamps}>{data.current ? <>Modelled conditions at <time dateTime={new Date(data.current.time * 1000).toISOString()}>{clock.format(data.current.time * 1000)}</time>. </> : 'Current conditions unavailable. '}
        Retrieved <time dateTime={data.retrievedAt}>{clock.format(new Date(data.retrievedAt))}</time>.</p>
      <section className={styles.forecast} aria-labelledby="hourly-title"><h3 id="hourly-title">Next 24 hours</h3>
        {!forecast?.hourly.length ? <p>Hourly forecast unavailable.</p> : <>
          {forecast.hourly.length < 24 && <p>Hourly coverage is limited.</p>}
          <p id="hourly-navigation-help" className={styles.summaryNote}>Scroll for more hours. With a keyboard, focus the forecast and use the left and right arrow keys.</p>
          <div className={styles.hourlyScroller} role="group" aria-label="Hourly forecast" aria-describedby="hourly-navigation-help" tabIndex={0}>
          <ul className={styles.hours}>{forecast.hourly.map(hour => <li key={hour.time}>
            <time dateTime={new Date(hour.time * 1000).toISOString()}>{hourClock.format(hour.time * 1000)}</time>
            <strong>{temperatureLabel(hour.temperatureC, units)}</strong><span>{conditionName(hour.code)}</span>
            <span>{hour.precipitationChance === null ? 'Chance unavailable' : `${Math.round(hour.precipitationChance)}% precipitation`}</span>
          </li>)}</ul></div>
        </>}
      </section>
      <section className={styles.forecast} aria-labelledby="daily-title"><h3 id="daily-title"><button className={styles.dailyToggle} type="button" aria-expanded={dailyOpen} aria-controls="daily-content" onClick={() => setDailyOpen(value => !value)}>Seven-day outlook <span aria-hidden="true">{dailyOpen ? '−' : '+'}</span></button></h3>
        <div id="daily-content" hidden={!dailyOpen}>
        <p className={styles.summaryNote}>Calculated from hourly forecasts: high/low, peak hourly precipitation chance, and most frequent condition. Partial days are labelled.</p>
        <ul className={styles.days}>{forecast?.daily.map(day => <li key={day.date}>
          <div><time dateTime={day.date}>{dayClock.format(day.labelTime * 1000)}</time>{!day.complete && <span className={styles.partial}>Partial day</span>}</div>
          <span>{conditionName(day.code)}</span><strong>{temperatureLabel(day.highC, units)} <span className={styles.low}>/ {temperatureLabel(day.lowC, units)}</span></strong>
          <span>{day.precipitationChance === null ? 'Chance unavailable' : `${Math.round(day.precipitationChance)}% peak hourly chance`}</span>
        </li>)}</ul></div>
      </section>
      <p className={styles.attribution}>Weather data by <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">Open-Meteo</a> · <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>. Summaries calculated by City Weather Explorer.</p>
    </>}
    <p className={styles.privacy}>The weather provider receives the selected location to return conditions. Updates run while this page is visible.</p>
  </section>
}
