// Synthetic provider-shaped records for functional tests; no visitor locations or credentials.
export const testSecret = 'TEST_ONLY_location_reference_secret_32_bytes_minimum'
export const testApiKey = 'TEST_ONLY_geoapify_key'
export function providerPlace(overrides: Record<string, unknown> = {}) {
  return {
    place_id: 'fixture-newark-nj', city: 'Newark', name: 'Newark', state_code: 'NJ',
    country_code: 'us', postcode: '07102', lat: 40.7357, lon: -74.1724,
    result_type: 'city', timezone: { name: 'America/New_York' }, ...overrides,
  }
}
export const testOrigin = {
  kind: 'city' as const, retrievedAt: '2026-12-18T12:00:00.000Z',
  place: { id: 'fixture-newark-nj', city: 'Newark', state: 'NJ' as const, countryCode: 'us' as const,
    label: 'Newark, NJ', postcode: '07102', timeZone: 'America/New_York', coordinates: { lat: 40.7357, lon: -74.1724 } },
}
