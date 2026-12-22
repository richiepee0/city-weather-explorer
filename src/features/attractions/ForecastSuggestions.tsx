import type { RecommendationForecast } from '../../../shared/recommendations'
import type { Units } from '../../../shared/weather'
import styles from './AttractionsPanel.module.css'

function feelsLike(value: number, units: Units) {
  const formatted = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 }).format(units === 'imperial' ? value * 9 / 5 + 32 : value)
  return `${formatted}${units === 'imperial' ? '°F' : '°C'}`
}
export function ForecastSuggestions({ forecast, units, matching, active, nearestSelected }: {
  forecast: RecommendationForecast; units: Units; matching: number; active: boolean; nearestSelected: boolean
}) {
  if (forecast.status === 'unavailable') return <div className={styles.suggestions} aria-live="polite">
    <h3>Weather suggestions</h3><p>{forecast.reason === 'loading' ? 'Waiting for the forecast. Places are ordered by distance.'
      : forecast.reason === 'stale' || forecast.reason === 'failed' ? 'Weather suggestions are paused until weather is refreshed. Places remain ordered by distance.'
        : 'A complete three-hour forecast is unavailable. Places remain ordered by distance.'}</p>
  </div>
  const clock = new Intl.DateTimeFormat('en-US', { timeZone: forecast.timeZone, month: 'short', day: 'numeric', hour: 'numeric', timeZoneName: 'short' })
  const explanations = forecast.reasons.map(reason => {
    if (reason === 'precipitation') return `Precipitation chance reaches ${Math.round(forecast.peakPrecipitation)}%.`
    if (reason === 'cold') return `Forecast feels-like temperatures fall to ${feelsLike(forecast.minFeelsLikeC, units)}.`
    if (reason === 'heat') return `Forecast feels-like temperatures reach ${feelsLike(forecast.maxFeelsLikeC, units)}.`
    if (reason === 'wintry') return 'Snow or freezing precipitation is forecast.'
    if (reason === 'thunderstorm') return 'Thunderstorms are forecast.'
    return 'Lower precipitation chances, moderate feels-like temperatures, and clear or cloudy conditions are forecast.'
  })
  return <div className={styles.suggestions} aria-live="polite"><h3>Weather suggestions</h3>
    <p className={styles.forecastHours}>Next three hourly forecasts: {forecast.hours.map((hour, index) => <span key={hour.time}>
      {index > 0 && ' · '}<time dateTime={new Date(hour.time * 1000).toISOString()}>{clock.format(hour.time * 1000)}</time>
    </span>)}</p>
    {explanations.length > 0 && <p>{explanations.join(' ')}</p>}
    <p>{active ? `${matching} possible ${forecast.preference} ${matching === 1 ? 'option is' : 'options are'} shown first; other places stay available.`
      : !forecast.preference ? 'These conditions do not give a clear category preference. Showing nearest places.'
        : !matching ? `This filter has no places with a clear ${forecast.preference} classification. Showing nearest places.`
          : nearestSelected ? 'Nearest first is selected. You can switch to weather suggestions.' : 'Showing nearest places.'}</p>
    <p className={styles.note}>Settings are inferred from reviewed category rules, not verified venue facilities. Mixed or uncertain places stay unclassified. Check facilities and opening hours separately.</p>
  </div>
}
