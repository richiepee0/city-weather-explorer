import { z } from 'zod'

// Fixed synthetic compatibility workloads. These are not production provider adapters.
const scenarioSchema = z.enum(['location', 'nearby', 'attractions', 'weather'])
type Scenario = z.infer<typeof scenarioSchema>
const propertiesSchema = z.object({
  place_id: z.string().max(160),
  name: z.string().max(160).nullable(),
  country_code: z.literal('us'),
  state_code: z.enum(['NJ', 'NY']),
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  categories: z.array(z.string().max(80)).max(4),
})
const collectionSchema = z.object({
  type: z.literal('FeatureCollection'),
  features: z.array(z.object({ properties: propertiesSchema })).max(40),
})
type Place = z.infer<typeof propertiesSchema>
const origin = { lat: 40.7357, lon: -74.1724 } // Public city-center fixture; no device location.

function fixtureCollection(count: number, offset = 0, category = 'populated_place.city') {
  return JSON.stringify({
    type: 'FeatureCollection',
    features: Array.from({ length: count }, (_, i) => ({
      properties: {
        place_id: `fixture-${i + offset}`,
        name: `Synthetic place ${i + offset}`,
        country_code: 'us', state_code: 'NJ',
        lat: origin.lat + (i + 1) * 0.003,
        lon: origin.lon + (i + 1) * 0.003,
        categories: [category],
      },
    })),
  })
}

function parseCollection(body: string) {
  return collectionSchema.parse(JSON.parse(body) as unknown).features.map(f => f.properties)
}

async function signingCheck(places: Place[]) {
  const encoder = new TextEncoder()
  // Public test key: never use this value or these fixture descriptors for real locations.
  const key = await crypto.subtle.importKey(
    'raw', encoder.encode('synthetic-preview-probe-public-fixture-key'),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'],
  )
  let verified = 0
  for (const place of places) {
    const body = encoder.encode(JSON.stringify({
      version: 1, source: 'fixture', id: place.place_id,
      lat: place.lat, lon: place.lon, label: place.name,
      timeZone: 'America/New_York', expiresAt: 1_800_000_000,
    }))
    const signature = await crypto.subtle.sign('HMAC', key, body)
    if (!await crypto.subtle.verify('HMAC', key, signature, body)) throw new Error('Fixture verification failed')
    verified += 1
  }
  return verified
}

function distanceMeters(place: Place) {
  const radians = Math.PI / 180
  const a = Math.sin((place.lat - origin.lat) * radians / 2) ** 2
    + Math.cos(origin.lat * radians) * Math.cos(place.lat * radians)
    * Math.sin((place.lon - origin.lon) * radians / 2) ** 2
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

async function runScenario(scenario: Scenario) {
  if (scenario === 'location') {
    const body = fixtureCollection(5)
    const places = parseCollection(body)
    return { parsedRecords: places.length, bytesParsed: body.length, verified: await signingCheck(places) }
  }
  if (scenario === 'nearby') {
    const candidateBody = fixtureCollection(40)
    const candidates = parseCollection(candidateBody)
    const canonicalBodies = Array.from({ length: 12 }, (_, i) => fixtureCollection(1, i % 7))
    const canonical = canonicalBodies.flatMap(parseCollection)
    const cities = [...new Map(canonical.map(place => [place.place_id, place])).values()]
      .filter(place => place.place_id !== 'fixture-0' && distanceMeters(place) <= 48_280.32)
      .sort((a, b) => distanceMeters(a) - distanceMeters(b)).slice(0, 5)
    return {
      parsedRecords: candidates.length + canonical.length,
      bytesParsed: candidateBody.length + canonicalBodies.reduce((n, body) => n + body.length, 0),
      uniqueCities: cities.length, verified: await signingCheck(cities),
    }
  }
  if (scenario === 'attractions') {
    const bodies = ['entertainment.museum', 'leisure.park', 'tourism.sights']
      .map((category, i) => fixtureCollection(20, i * 15, category))
    const places = bodies.flatMap(parseCollection)
    const named = [...new Map(places.filter(p => p.name?.trim()).map(p => [p.place_id, p])).values()]
    return { parsedRecords: places.length, bytesParsed: bodies.reduce((n, body) => n + body.length, 0), namedPlaces: named.length }
  }
  const count = 240
  const body = JSON.stringify({
    timezone: 'UTC',
    hourly: {
      time: Array.from({ length: count }, (_, i) => 1_800_000_000 + i * 3600),
      temperature_2m: Array.from({ length: count }, (_, i) => 10 + i % 10),
      precipitation_probability: Array.from({ length: count }, (_, i) => i % 101),
    },
  })
  const array = z.array(z.number()).length(count)
  const forecast = z.object({
    timezone: z.literal('UTC'),
    hourly: z.object({ time: array, temperature_2m: array, precipitation_probability: array }),
  }).parse(JSON.parse(body) as unknown)
  const normalized = forecast.hourly.time.map((time, i) => ({
    time: new Date(time * 1000).toISOString(),
    temperatureC: forecast.hourly.temperature_2m[i],
    precipitationProbability: forecast.hourly.precipitation_probability[i],
  }))
  return { parsedRecords: normalized.length, bytesParsed: body.length, firstHour: normalized[0].time }
}

const prefix = '/api/preview-probe/'
const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }

export async function handlePreviewProbe(request: Request): Promise<Response | null> {
  const path = new URL(request.url).pathname
  if (!path.startsWith(prefix)) return null
  const scenario = scenarioSchema.safeParse(path.slice(prefix.length))
  if (!scenario.success) return Response.json({ error: 'Unknown fixture scenario' }, { status: 404, headers })
  if (request.method !== 'GET') {
    return Response.json({ error: 'Use GET' }, { status: 405, headers: { ...headers, Allow: 'GET' } })
  }
  try {
    const result = await runScenario(scenario.data)
    return Response.json({ status: 'ok', synthetic: true, upstreamCalls: 0, scenario: scenario.data, ...result }, { headers })
  } catch {
    return Response.json({ error: 'Fixture runtime check failed' }, { status: 500, headers })
  }
}
