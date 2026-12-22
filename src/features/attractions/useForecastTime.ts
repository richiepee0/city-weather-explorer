import { useEffect, useState } from 'react'
import { WEATHER_FRESH_MS } from '../../../shared/weather'

export function useForecastTime(retrievedAt?: string) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const update = () => {
      const current = Date.now(); setNow(current)
      const expires = Date.parse(retrievedAt ?? '') + WEATHER_FRESH_MS
      const delay = Number.isFinite(expires) && expires > current ? Math.min(60000, expires - current + 1) : 60000
      if (document.visibilityState !== 'hidden') timer = setTimeout(update, delay)
    }
    const visible = () => { clearTimeout(timer); if (document.visibilityState !== 'hidden') update() }
    timer = setTimeout(update, 0)
    document.addEventListener('visibilitychange', visible)
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', visible) }
  }, [retrievedAt])
  return now
}
