import { useState } from 'react'
import type { LocationResolveResponse } from '../../../shared/contracts/location'
import type { Units } from '../../../shared/weather'
import { NearbyPanel } from '../nearby/NearbyPanel'
import { WeatherView } from './WeatherPanel'
import { useWeather } from './useWeather'
import { AttractionsPanel } from '../attractions/AttractionsPanel'
import styles from './LocationDashboard.module.css'

export function LocationDashboard({ selection, onSelect }: { selection: LocationResolveResponse; onSelect: (selection: LocationResolveResponse) => void }) {
  // One query owner drives both the displayed forecast and local suggestions.
  const weather = useWeather(selection)
  const [units, setUnits] = useState<Units>(() => {
    try { return localStorage.getItem('cwe.units') === 'metric' ? 'metric' : 'imperial' } catch { return 'imperial' }
  })
  const changeUnits = (value: Units) => {
    setUnits(value)
    try { localStorage.setItem('cwe.units', value) } catch { /* Session preference still works. */ }
  }
  return <div className={styles.dashboard}><div className={styles.weather}><WeatherView selection={selection} units={units} onUnitsChange={changeUnits} weather={weather} /></div>
    <div className={styles.attractions}><AttractionsPanel key={selection.descriptor} selection={selection} units={units} forecast={weather.data}
      forecastFailed={weather.isError} forecastStale={weather.isStale} forecastLoading={weather.isPending} /></div>
    <div className={styles.nearby}><NearbyPanel key={selection.descriptor} selection={selection} units={units} onSelect={onSelect} /></div></div>
}
