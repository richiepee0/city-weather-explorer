import { useState } from 'react'
import type { Attraction, PhotoDiagnostic } from '../../../shared/contracts/attractions'
import styles from './AttractionsPanel.module.css'

export function AttractionPhoto({ place, status, diagnostic }: { place: Attraction; status?: string; diagnostic?: PhotoDiagnostic }) {
  const [failed, setFailed] = useState(false)
  const photo = failed ? undefined : place.photo
  const kind = place.categories.includes('nails') ? 'Nail salon' : place.categories.includes('spas') ? 'Spa' : place.categories.includes('restaurants') ? 'Restaurant' : place.categories.includes('zoos') ? 'Zoo' : place.categories.includes('museums') ? 'Museum' : place.categories.includes('parks') ? 'Park' : 'Landmark'
  return <figure className={styles.photo} data-photo-status={failed ? 'image_failed' : diagnostic?.status ?? (photo ? 'available' : undefined)} data-photo-stage={diagnostic?.stage} data-photo-reason={diagnostic?.reason} data-photo-http-status={diagnostic?.upstreamStatus}>
    {photo ? <><img src={photo.url} alt={place.name} width={640} height={360} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
      <figcaption><a href={photo.pageUrl} target="_blank" rel="noopener noreferrer">Photo of {place.name}</a> · {photo.author} · <a href={photo.licenseUrl} target="_blank" rel="noopener noreferrer">{photo.license}</a></figcaption></>
      : <div className={styles.photoFallback}><svg viewBox="0 0 160 80" aria-hidden="true" focusable="false">
        <circle cx="124" cy="18" r="9" /><path d="M8 65 44 24 76 65M57 65 91 35 121 65M11 69H149" />
        <path d={kind === 'Museum' || kind === 'Landmark' ? 'M59 36 80 23 101 36ZM64 40V59M80 40V59M96 40V59M59 63H101' : kind === 'Restaurant' ? 'M55 24V48M47 24V35Q55 45 63 35V24M93 24V65M55 48V65' : kind === 'Spa' || kind === 'Nail salon' ? 'M57 56Q46 32 80 22Q114 32 103 56Q80 74 57 56Z' : 'M129 40V62M118 49 129 35 140 49Z'} />
      </svg><span>{kind} illustration</span><span>{failed ? 'Venue photo unavailable' : status ?? 'Venue photo unavailable'}</span></div>}
  </figure>
}
