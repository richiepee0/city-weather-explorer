import { DurableObject } from 'cloudflare:workers'
import { coordinatesSchema, locationSearchRequestSchema, type LocationSearchRequest } from '../shared/contracts/location'
import { BudgetedGeoapify, type BudgetReply } from './providers/geoapify-budget'
import { Geoapify } from './providers/geoapify'
import { weatherLookupSchema, type WeatherLookup } from '../shared/contracts/weather'
import { BudgetedWeather, type WeatherReply } from './providers/weather-budget'
import { OpenMeteo } from './providers/open-meteo'
import { NearbyDiscovery, type NearbyReply } from './providers/nearby'
import { discoverCandidates } from './providers/geoapify-places'
import { AttractionsDiscovery, type AttractionsReply } from './providers/attractions'
import { AttractionPhotos } from './providers/attraction-photos'
import { loadAttractionCategory } from './providers/attraction-places'
import { enabledAttractionCategorySchema, attractionPhotoRequestSchema, type AttractionCategory } from '../shared/contracts/attractions'
import { VenuePhotos } from './providers/venue-photos'
import { loadAttractionDetails } from './providers/attraction-details'

type BudgetEnv = { GEOAPIFY_API_KEY?: string; UPSTREAM_LOOKUPS_ENABLED?: string; WEATHER_LOOKUPS_ENABLED?: string; NEARBY_LOOKUPS_ENABLED?: string; ATTRACTIONS_LOOKUPS_ENABLED?: string }
export class GeoapifyBudget extends DurableObject<BudgetEnv> {
  private readonly provider: BudgetedGeoapify
  private readonly weatherProvider: BudgetedWeather
  private readonly nearbyProvider: NearbyDiscovery
  private readonly attractionsProvider: AttractionsDiscovery
  private readonly photos = new AttractionPhotos()
  private readonly venuePhotos: VenuePhotos
  constructor(ctx: DurableObjectState, env: BudgetEnv) {
    super(ctx, env)
    this.provider = new BudgetedGeoapify(ctx.storage, new Geoapify(env.GEOAPIFY_API_KEY ?? ''))
    this.weatherProvider = new BudgetedWeather(ctx.storage, input => new OpenMeteo().lookup(input))
    this.nearbyProvider = new NearbyDiscovery({
      reverse: (point, timeoutMs = 5000) => this.provider.bounded(ms => new Geoapify(env.GEOAPIFY_API_KEY ?? '', undefined, ms).reverse(point), Date.now() + timeoutMs),
      candidates: (point, offset, timeoutMs) => this.provider.bounded(ms => discoverCandidates(env.GEOAPIFY_API_KEY ?? '', point, offset, ms), Date.now() + timeoutMs),
    })
    this.attractionsProvider = new AttractionsDiscovery((point, category, deadline) =>
      this.provider.bounded(ms => loadAttractionCategory(env.GEOAPIFY_API_KEY ?? '', point, category, ms), deadline))
    this.venuePhotos = new VenuePhotos(place => this.provider.bounded(ms => loadAttractionDetails(env.GEOAPIFY_API_KEY ?? '', place, ms), Date.now() + 8000), this.photos)
  }
  private disabled(): Extract<BudgetReply, { ok: false }> | null {
    if (this.env.UPSTREAM_LOOKUPS_ENABLED !== 'true' || !this.env.GEOAPIFY_API_KEY || this.env.GEOAPIFY_API_KEY.startsWith('replace-with-')) {
      return { ok: false, status: 503, code: 'SERVICE_UNAVAILABLE', message: 'Location lookups are not enabled or configured.' }
    }
    return null
  }
  async search(input: LocationSearchRequest): Promise<BudgetReply> {
    const disabled = this.disabled()
    if (disabled) return disabled
    const parsed = locationSearchRequestSchema.safeParse(input)
    if (!parsed.success) return { ok: false, status: 400, code: 'INVALID_INPUT', message: 'Enter a valid city or ZIP.' }
    return this.provider.search(parsed.data)
  }
  async reverse(coordinates: { lat: number; lon: number }): Promise<BudgetReply> {
    const disabled = this.disabled()
    if (disabled) return disabled
    const parsed = coordinatesSchema.safeParse(coordinates)
    if (!parsed.success) return { ok: false, status: 400, code: 'INVALID_INPUT', message: 'Enter valid coordinates.' }
    return this.provider.reverse(parsed.data)
  }
  async weather(input: WeatherLookup): Promise<WeatherReply> {
    if (this.env.WEATHER_LOOKUPS_ENABLED !== 'true') return { ok: false, status: 503, code: 'SERVICE_UNAVAILABLE', message: 'Weather lookups are not enabled yet.' }
    const parsed = weatherLookupSchema.safeParse(input)
    if (!parsed.success) return { ok: false, status: 400, code: 'INVALID_INPUT', message: 'Select a valid weather location.' }
    return this.weatherProvider.weather(parsed.data)
  }
  async nearby(input: { lat: number; lon: number }): Promise<NearbyReply> {
    const disabled = this.disabled()
    if (disabled) return disabled
    if (this.env.NEARBY_LOOKUPS_ENABLED !== 'true') return { ok: false, status: 503, code: 'SERVICE_UNAVAILABLE', message: 'Nearby discovery is not enabled yet.' }
    const parsed = coordinatesSchema.safeParse(input)
    if (!parsed.success) return { ok: false, status: 400, code: 'INVALID_INPUT', message: 'Select a valid location.' }
    return this.nearbyProvider.discover(parsed.data)
  }
  async attractions(input: { lat: number; lon: number }, category?: AttractionCategory): Promise<AttractionsReply> {
    const disabled = this.disabled()
    if (disabled) return disabled
    if (this.env.ATTRACTIONS_LOOKUPS_ENABLED !== 'true') return { ok: false, status: 503, code: 'SERVICE_UNAVAILABLE', message: 'Attraction discovery is not enabled yet.' }
    const parsed = coordinatesSchema.safeParse(input)
    if (!parsed.success) return { ok: false, status: 400, code: 'INVALID_INPUT', message: 'Select a valid location.' }
    if (category !== undefined && !enabledAttractionCategorySchema.safeParse(category).success) return { ok: false, status: 400, code: 'INVALID_INPUT', message: 'Select a valid category.' }
    const deadline = Date.now() + 15000
    const reply = await this.attractionsProvider.discover(parsed.data, category)
    if (reply.ok) {
      reply.result.places = await this.photos.enrich(reply.result.places, deadline)
      this.venuePhotos.register(reply.result.places)
    }
    return reply
  }
  async attractionPhoto(input: { lat: number; lon: number }, placeId: string) {
    const disabled = this.disabled()
    if (disabled) return disabled
    if (this.env.ATTRACTIONS_LOOKUPS_ENABLED !== 'true') return { ok: false as const, status: 503, code: 'SERVICE_UNAVAILABLE' as const, message: 'Place photos are not enabled.' }
    const coordinates = coordinatesSchema.safeParse(input), id = attractionPhotoRequestSchema.shape.placeId.safeParse(placeId)
    if (!coordinates.success || !id.success) return { ok: false as const, status: 400, code: 'INVALID_INPUT' as const, message: 'Select a valid venue.' }
    return this.venuePhotos.lookup(coordinates.data, id.data)
  }
}
