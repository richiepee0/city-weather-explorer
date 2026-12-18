import { useQuery } from '@tanstack/react-query'
import { getServiceHealth } from './api'

export function useServiceHealth() {
  return useQuery({
    queryKey: ['service-health'],
    queryFn: ({ signal }) => getServiceHealth(signal),
  })
}
