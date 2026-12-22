import { useState } from 'react'
import type { LocationResolveResponse } from '../../../shared/contracts/location'
import type { Units } from '../../../shared/weather'
import { NearbyPanel } from '../nearby/NearbyPanel'
import { WeatherPanel } from './WeatherPanel'
import { AttractionsPanel } from '../attractions/AttractionsPanel'
import styles from './LocationDashboard.module.css'

export function LocationDashboard({ selection, onSelect }: { selection: LocationResolveResponse; onSelect: (selection: LocationResolveResponse) => void }) {
  const [units, setUnits] = useState<Units>(() => {
    try { return localStorage.getItem('cwe.units') === 'metric' ? 'metric' : 'imperial' } catch { return 'imperial' }
  })
  const changeUnits = (value: Units) => {
    setUnits(value)
    try { localStorage.setItem('cwe.units', value) } catch { /* Session preference still works. */ }
  }
  return <><div className={styles.dashboard}><WeatherPanel selection={selection} units={units} onUnitsChange={changeUnits} />
    <NearbyPanel key={selection.descriptor} selection={selection} units={units} onSelect={onSelect} /></div>
    <AttractionsPanel key={selection.descriptor} selection={selection} units={units} /></>
}
