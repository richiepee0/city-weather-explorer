import { useState } from 'react'
import type { LocationResolveResponse } from '../../../shared/contracts/location'
import { attractionCategories, attractionCategoryLabels, type AttractionCategory } from '../../../shared/contracts/attractions'
import type { Units } from '../../../shared/weather'
import { distanceLabel } from '../../../shared/distance'
import { useAttractions } from './useAttractions'
import { attractionLinks } from './links'
import type { WeatherResponse } from '../../../shared/contracts/weather'
import { attractionExplanation, attractionSetting, orderAttractions, recommendationForecast } from '../../../shared/recommendations'
import { VenuePhoto } from './VenuePhoto'
import { ForecastSuggestions } from './ForecastSuggestions'
import { useForecastTime } from './useForecastTime'
import styles from './AttractionsPanel.module.css'

export function AttractionsPanel({ selection, units, forecast, forecastFailed, forecastStale, forecastLoading }: {
  selection: LocationResolveResponse; units: Units; forecast?: WeatherResponse; forecastFailed?: boolean; forecastStale?: boolean; forecastLoading?: boolean
}) {
  const [category, setCategory] = useState<AttractionCategory | 'all'>('all')
  const remoteCategory = category === 'restaurants' || category === 'spas' || category === 'nails' ? category : undefined
  const query = useAttractions(selection, remoteCategory)
  const [limit, setLimit] = useState(6)
  const [order, setOrder] = useState<'weather' | 'distance'>('weather')
  const data = query.data, places = data?.places ?? []
  const filtered = category === 'all' ? places : places.filter(place => place.categories.includes(category))
  const now = useForecastTime(forecast?.retrievedAt)
  const outlook = recommendationForecast(forecast, { now, timeZone: selection.location.place.timeZone,
    failed: forecastFailed, stale: forecastStale, loading: forecastLoading })
  const preference = outlook.status === 'available' ? outlook.preference : null
  const matching = preference ? filtered.filter(place => attractionSetting(place) === preference).length : 0
  const suggested = order === 'weather' && matching > 0 && preference !== null
  const displayed = orderAttractions(filtered, suggested ? preference : null)
  const categoryUnavailable = category !== 'all' && data?.meta.unavailable.includes(category)
  const clock = new Intl.DateTimeFormat('en-US', { timeZone: selection.location.place.timeZone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })
  return <section className={styles.panel} aria-labelledby="attractions-title">
    <div className={styles.heading}><div><p className={styles.eyebrow}>Make a plan</p><h2 id="attractions-title" tabIndex={-1}>Places to explore near {selection.location.place.label}</h2></div>
      <button type="button" onClick={query.refresh} disabled={query.isFetching || query.limited}>{query.isFetching ? 'Finding places…' : 'Refresh places'}</button></div>
    <p>Attractions, restaurants, spas, and nail salons within {distanceLabel(24140.16, units)}. Choose a category to plan your visit. Distances are approximate straight-line estimates.</p>
    {category === 'nails' && <p className={styles.note}>Find nail salons for a manicure or pedicure. Confirm services, appointments and prices with the salon. Results favour venues with “nail” in their listed name and may miss others.</p>}
    {category === 'spas' && <p className={styles.note}>Confirm treatments, indoor/outdoor facilities, appointments and prices with the spa.</p>}
    {category === 'restaurants' && <p className={styles.note}>Confirm opening hours, reservations and indoor or outdoor seating with the restaurant.</p>}
    {category === 'all' && <p className={styles.note}>Browse museums, parks, landmarks and zoos, or choose dining and self-care from the categories below.</p>}
    {selection.location.kind === 'zip' && <p>Distances start at the ZIP area's representative point.</p>}
    <ForecastSuggestions forecast={outlook} units={units} matching={matching} active={suggested} nearestSelected={order === 'distance'} />
    <div role="group" aria-label="Attraction order" className={styles.filters}>
      <button type="button" aria-pressed={suggested} disabled={!matching || !preference} onClick={() => { setOrder('weather'); setLimit(6) }}>Weather suggestions</button>
      <button type="button" aria-pressed={!suggested} onClick={() => { setOrder('distance'); setLimit(6) }}>Nearest first</button>
    </div>
    <div role="group" aria-label="Attraction categories" className={styles.filters}>
      {(['all', ...attractionCategories] as const).map(value => <button type="button" key={value} aria-pressed={category === value}
        onClick={() => { setCategory(value); setLimit(6) }}>{value === 'all' ? 'Attractions' : attractionCategoryLabels[value]}
        {data && (remoteCategory ? value === category : !['restaurants', 'spas', 'nails'].includes(value)) && <span> ({value === 'all' ? places.length : places.filter(place => place.categories.includes(value)).length})</span>}</button>)}
    </div>
    <div aria-live="polite" aria-busy={query.isFetching}>
      {query.isPending && <p>Finding places to explore…</p>}
      {query.isError && <p role="alert" className={styles.warning}>{data ? 'Refresh failed; showing previously retrieved places. ' : ''}{query.error.message}</p>}
      {data?.meta.partial && <p className={styles.warning}>{data.meta.unavailable.length
        ? `Some categories could not be loaded: ${data.meta.unavailable.map(value => attractionCategoryLabels[value]).join(', ')}.`
        : 'Some place records could not be used. Available places are shown.'}</p>}
      {data && !filtered.length && <p>{categoryUnavailable ? `${attractionCategoryLabels[category as AttractionCategory]} could not be loaded. Refresh places to try again.`
        : category === 'all' ? 'No named places were returned in the available results. Try another location or refresh later.' : `No ${attractionCategoryLabels[category].toLowerCase()} were returned in the available results.`}</p>}
      {data && query.isStale && !query.isFetching && !query.isError && <p>The place list is over an hour old. Refresh for an update.</p>}
      {data && <p className={styles.note}>{filtered.length} {filtered.length === 1 ? 'place' : 'places'} in this filter. Places may belong to more than one category.</p>}
    </div>
    {displayed.length > 0 && <ul className={styles.grid}>{displayed.slice(0, limit).map(place => {
      const links = attractionLinks(place)
      return <li className={styles.card} key={place.id}><VenuePhoto place={place} selection={query.selection} retrievedAt={data!.meta.retrievedAt} /><p className={styles.category}>{place.categories.map(value => attractionCategoryLabels[value]).join(' · ')}</p>
        {suggested && <p className={styles.setting}>{attractionSetting(place) === preference ? `Good weather fit · ${preference === 'indoor' ? 'Possible indoor visit' : 'Usually outdoors'}`
          : attractionSetting(place) === 'unknown' ? 'Weather fit unconfirmed' : `${attractionSetting(place) === 'indoor' ? 'Indoor' : 'Outdoor'} visit`}</p>}
        <h3>{place.name}</h3><p className={styles.reason}>{attractionExplanation(place, outlook, units)}</p><p>{distanceLabel(place.distanceMeters, units)} straight-line</p>
        <p className={styles.address}>{place.address ?? 'Address unavailable.'}</p>
        <div className={styles.links}>
          <a href={links.map} target="_blank" rel="noopener noreferrer" aria-label={`View map for ${place.name} on Google Maps`}>View map</a>
          <a href={links.directions} target="_blank" rel="noopener noreferrer" aria-label={`Get directions to ${place.name} on Google Maps`}>Directions</a>
          {place.website && <a href={place.website} target="_blank" rel="noopener noreferrer" aria-label={`Visit the website listed for ${place.name}`}>Website</a>}
        </div></li>
    })}</ul>}
    {filtered.length > limit && <button type="button" className={styles.more} onClick={() => setLimit(value => value + 6)}>Show more places ({filtered.length - limit} remaining)</button>}
    {data && <p className={styles.note}>Retrieved <time dateTime={data.meta.retrievedAt}>{clock.format(new Date(data.meta.retrievedAt))}</time>. Showing a bounded set of provider results; additional places may be missing.</p>}
    <p className={styles.note}>Place information by <a href="https://www.geoapify.com/" target="_blank" rel="noreferrer">Geoapify</a> · <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a>. Photos load from Wikimedia when available; credits appear with each photo. Illustrations are labelled. Maps and website links open another site.</p>
  </section>
}
