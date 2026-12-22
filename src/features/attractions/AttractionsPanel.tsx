import { useState } from 'react'
import type { LocationResolveResponse } from '../../../shared/contracts/location'
import { attractionCategories, attractionCategoryLabels, type AttractionCategory } from '../../../shared/contracts/attractions'
import type { Units } from '../../../shared/weather'
import { distanceLabel } from '../../../shared/distance'
import { useAttractions } from './useAttractions'
import { attractionLinks } from './links'
import styles from './AttractionsPanel.module.css'

export function AttractionsPanel({ selection, units }: { selection: LocationResolveResponse; units: Units }) {
  const query = useAttractions(selection)
  const [category, setCategory] = useState<AttractionCategory | 'all'>('all')
  const [limit, setLimit] = useState(12)
  const data = query.data, places = data?.places ?? []
  const filtered = category === 'all' ? places : places.filter(place => place.categories.includes(category))
  const categoryUnavailable = category !== 'all' && data?.meta.unavailable.includes(category)
  const clock = new Intl.DateTimeFormat('en-US', { timeZone: selection.location.place.timeZone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })
  return <section className={styles.panel} aria-labelledby="attractions-title">
    <div className={styles.heading}><div><p className={styles.eyebrow}>Make a plan</p><h2 id="attractions-title">Places to explore near {selection.location.place.label}</h2></div>
      <button type="button" onClick={query.refresh} disabled={query.isFetching || query.limited}>{query.isFetching ? 'Finding places…' : 'Refresh places'}</button></div>
    <p>Museums, parks, and landmarks within {distanceLabel(24140.16, units)}. Distances are approximate straight-line estimates.</p>
    {selection.location.kind === 'zip' && <p>Distances start at the ZIP area's representative point.</p>}
    <div role="group" aria-label="Attraction categories" className={styles.filters}>
      {(['all', ...attractionCategories] as const).map(value => <button type="button" key={value} aria-pressed={category === value}
        onClick={() => { setCategory(value); setLimit(12) }}>{value === 'all' ? 'All places' : attractionCategoryLabels[value]}
        {data && <span> ({value === 'all' ? places.length : places.filter(place => place.categories.includes(value)).length})</span>}</button>)}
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
    {filtered.length > 0 && <ul className={styles.grid}>{filtered.slice(0, limit).map(place => {
      const links = attractionLinks(place)
      return <li className={styles.card} key={place.id}><p className={styles.category}>{place.categories.map(value => attractionCategoryLabels[value]).join(' · ')}</p>
        <h3>{place.name}</h3><p>{distanceLabel(place.distanceMeters, units)} straight-line</p>
        <p className={styles.address}>{place.address ?? 'Address unavailable.'}</p>
        <div className={styles.links}>
          <a href={links.map} target="_blank" rel="noopener noreferrer" aria-label={`View ${place.name} on Google Maps`}>View map</a>
          <a href={links.directions} target="_blank" rel="noopener noreferrer" aria-label={`Get directions to ${place.name} on Google Maps`}>Directions</a>
          {place.website && <a href={place.website} target="_blank" rel="noopener noreferrer" aria-label={`Visit the website listed for ${place.name}`}>Website</a>}
        </div></li>
    })}</ul>}
    {filtered.length > limit && <button type="button" className={styles.more} onClick={() => setLimit(value => value + 12)}>Show more places ({filtered.length - limit} remaining)</button>}
    {data && <p className={styles.note}>Retrieved <time dateTime={data.meta.retrievedAt}>{clock.format(new Date(data.meta.retrievedAt))}</time>. Showing a bounded set of provider results; additional places may be missing.</p>}
    <p className={styles.note}>Place information by <a href="https://www.geoapify.com/" target="_blank" rel="noreferrer">Geoapify</a> · <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a>. Maps and website links open another site.</p>
  </section>
}
