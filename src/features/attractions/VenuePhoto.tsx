import { useQuery } from '@tanstack/react-query'
import type { Attraction } from '../../../shared/contracts/attractions'
import type { LocationResolveResponse } from '../../../shared/contracts/location'
import { WeatherError, weatherIdentity } from '../weather/api'
import { loadVenuePhoto } from './api'
import { AttractionPhoto } from './AttractionPhoto'

export function VenuePhoto({ place, selection, retrievedAt }: { place: Attraction; selection: LocationResolveResponse; retrievedAt: string }) {
  const query = useQuery({ queryKey: ['venue-photo', weatherIdentity(selection), place.id, retrievedAt],
    enabled: !place.photo, staleTime: 3600000, gcTime: 3600000, retry: false,
    refetchOnMount: false, refetchOnWindowFocus: false, refetchOnReconnect: false,
    queryFn: ({ signal }) => loadVenuePhoto(selection, place.id, signal) })
  const photo = place.photo ?? query.data?.photo ?? undefined
  const unavailable = query.data?.diagnostic?.status === 'metadata_unavailable'
  const refreshPlaces = query.error instanceof WeatherError && query.error.code === 'INVALID_INPUT'
  return <><AttractionPhoto key={photo?.url ?? 'none'} place={photo ? { ...place, photo } : place}
    diagnostic={query.data?.diagnostic}
    status={photo ? undefined : refreshPlaces ? 'Refresh places to find this photo' : query.isError || unavailable ? 'Photo lookup unavailable' : query.isPending ? 'Finding venue photo…' : undefined} />
    {(query.isError || unavailable) && !photo && !refreshPlaces && <button type="button" disabled={query.isFetching} onClick={() => void query.refetch({ cancelRefetch: false })} aria-label={`Try photo again for ${place.name}`}>Try photo again</button>}</>
}
