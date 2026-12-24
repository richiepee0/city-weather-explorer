import { z } from 'zod'
import { attractionPhotoSchema, commonsFileSchema, sourceCommonsFile, wikipediaTitleSchema, wikidataIdSchema, type Attraction, type PhotoDiagnostic } from '../../shared/contracts/attractions'
import { compareText } from '../../shared/attraction-identity'
import { distanceMeters } from '../../shared/distance'
import { ApiFault, readLimitedJson } from '../http'

type Photo = z.infer<typeof attractionPhotoSchema>
type Entry<T> = { value: T; until: number }
const licenseUrls: Record<Photo['license'], string> = {
  'CC BY 4.0': 'https://creativecommons.org/licenses/by/4.0/', 'CC BY-SA 4.0': 'https://creativecommons.org/licenses/by-sa/4.0/',
  'CC BY 3.0': 'https://creativecommons.org/licenses/by/3.0/', 'CC BY-SA 3.0': 'https://creativecommons.org/licenses/by-sa/3.0/',
  CC0: 'https://creativecommons.org/publicdomain/zero/1.0/', 'Public domain': 'https://creativecommons.org/publicdomain/mark/1.0/',
}
type ArticleFile = { file: string; shared: string }
const metadataText = (value: string) => value.replace(/<[^>]*>/gu, '').replace(/&amp;/gu, '&').replace(/&quot;/gu, '"')
  .replace(/&#39;|&apos;/gu, "'").replace(/&nbsp;/gu, ' ').replace(/&#(x[\da-f]+|\d+);/giu, (_match, digits: string) => {
    const code = digits.toLowerCase().startsWith('x') ? parseInt(digits.slice(1), 16) : Number(digits)
    return code >= 32 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : ''
  }).replace(/\s+/gu, ' ').trim()
const entitiesSchema = z.object({ entities: z.record(z.string(), z.unknown()) })
const entitySchema = z.object({ claims: z.object({ P18: z.array(z.unknown()).max(100).optional() }).optional() })
const imageClaimSchema = z.object({
  rank: z.string().optional(), mainsnak: z.object({ datavalue: z.object({ value: z.string(), type: z.literal('string') }) }),
})
const titleLinksSchema = z.array(z.object({ from: z.string(), to: z.string() })).max(100).optional()
const filesSchema = z.object({ query: z.object({ pages: z.array(z.unknown()).max(50), normalized: titleLinksSchema, redirects: titleLinksSchema }) })
const fileSchema = z.object({ title: z.string(), imageinfo: z.array(z.object({
  thumburl: z.string().optional(), descriptionurl: z.string(), mime: z.string(),
  extmetadata: z.record(z.string(), z.object({ value: z.string() })),
})).max(1).optional() })

// Optional media enrichment uses exact source-supplied venue references, never
// name/image search. Metadata-only caches contain no visitor origin or identity.
export class AttractionPhotos {
  private readonly entities = new Map<string, Entry<string | null>>()
  private readonly files = new Map<string, Entry<Photo | null>>()
  private readonly wikipedia = new Map<string, Entry<string | null>>()
  private readonly articles = new Map<string, Entry<ArticleFile | null>>()
  private busy = false
  private retryAt = 0
  private readonly fetcher: typeof fetch
  private readonly now: () => number
  constructor(fetcher: typeof fetch = fetch, now = Date.now) {
    // Native Workers fetch rejects a client instance as its receiver.
    this.fetcher = (input, init) => fetcher(input, init); this.now = now
  }
  private get<T>(cache: Map<string, Entry<T>>, key: string) {
    const entry = cache.get(key)
    if (entry && entry.until > this.now()) return entry
    cache.delete(key); return undefined
  }
  private put<T>(cache: Map<string, Entry<T>>, key: string, value: T) {
    cache.delete(key)
    if (cache.size >= 256) cache.delete(cache.keys().next().value!)
    cache.set(key, { value, until: this.now() + (value === null ? 3600000 : 86400000) })
  }
  cooldownSeconds() { return Math.max(0, Math.ceil((this.retryAt - this.now()) / 1000)) }
  private async request(host: 'www.wikidata.org' | 'commons.wikimedia.org' | 'en.wikipedia.org', params: Record<string, string>, deadline: number, report: (value: PhotoDiagnostic) => void, requestLimit: number) {
    const stage = host === 'www.wikidata.org' ? 'wikidata' : host === 'commons.wikimedia.org' ? 'commons' : 'wikipedia'
    const unavailable = (reason: PhotoDiagnostic['reason'], upstreamStatus?: number) => report({ status: 'metadata_unavailable', reason, stage, ...(upstreamStatus ? { upstreamStatus } : {}) })
    if (this.now() >= deadline || this.now() < this.retryAt) { unavailable(this.now() < this.retryAt ? 'cooldown' : 'deadline'); return null }
    const url = new URL(`https://${host}/w/api.php`)
    for (const [key, value] of Object.entries({ ...params, format: 'json', formatversion: '2', maxlag: '5' })) url.searchParams.set(key, value)
    const controller = new AbortController(), timeoutMs = Math.min(requestLimit, deadline - this.now())
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await this.fetcher(url, { redirect: 'manual', signal: controller.signal,
        headers: { Accept: 'application/json', 'User-Agent': 'CityWeatherExplorer/0.1 (https://github.com/richiepee0/city-weather-explorer)' } })
      if (response.status === 429 || response.status === 503) {
        const raw = response.headers.get('Retry-After'), seconds = raw && /^\d+$/u.test(raw) ? Number(raw) : 60
        this.retryAt = this.now() + Math.min(86400, Math.max(1, seconds)) * 1000
      }
      if (!response.ok || !/^application\/(?:[\w.+-]+\+)?json(?:;|$)/iu.test(response.headers.get('Content-Type') ?? '')) { unavailable(response.ok ? 'invalid_response' : 'http', response.status); return null }
      const fault = new ApiFault(502, 'PROVIDER_INVALID_RESPONSE', 'Photo metadata unavailable.')
      return await readLimitedJson(response.body, host === 'www.wikidata.org' ? 2 * 1024 * 1024 : 512 * 1024, Math.max(1, deadline - this.now()), fault, fault)
    } catch (error) { unavailable(controller.signal.aborted ? 'timeout' : error instanceof ApiFault || error instanceof SyntaxError ? 'invalid_response' : 'network'); return null } finally { clearTimeout(timer) }
  }
  private async verifiedArticleFile(place: Attraction, deadline: number, report: (value: PhotoDiagnostic) => void, requestLimit: number) {
    const title = wikipediaTitleSchema.safeParse(place.name)
    if (!title.success) return null
    const key = JSON.stringify([title.data, place.state, place.coordinates.lat, place.coordinates.lon])
    const cached = this.get(this.articles, key)
    if (cached) return cached.value
    // Exact article lookup only. Public venue coordinates stay local and must
    // corroborate the article before any Commons file is accepted.
    const raw = await this.request('en.wikipedia.org', { action: 'query', titles: title.data, redirects: '1',
      prop: 'coordinates|pageimages', coprimary: 'primary', colimit: '1', piprop: 'name|thumbnail', pilicense: 'free', pithumbsize: '640' }, deadline, report, requestLimit)
    const parsed = z.object({ query: z.object({ normalized: titleLinksSchema, redirects: titleLinksSchema,
      pages: z.array(z.object({ title: z.string(), pageimage: z.string().optional(), thumbnail: z.object({ source: z.string() }).optional(),
        coordinates: z.array(z.object({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180), globe: z.literal('earth') })).max(1).optional() })).max(1),
    }) }).safeParse(raw)
    if (!parsed.success) { report({ status: 'metadata_unavailable', reason: 'invalid_response', stage: 'wikipedia' }); return null }
    let target = title.data
    const links = [...(parsed.data.query.normalized ?? []), ...(parsed.data.query.redirects ?? [])]
    for (let step = 0; step < 5; step++) { const link = links.find(link => link.from === target); if (!link) break; target = link.to }
    const page = parsed.data.query.pages.find(page => page.title === target), point = page?.coordinates?.[0]
    const named = commonsFileSchema.safeParse(page?.pageimage ? `File:${page.pageimage}` : undefined)
    const shared = sourceCommonsFile(page?.thumbnail?.source)
    // The thumbnail must identify the same file in Commons, excluding local
    // Wikipedia/fair-use images and same-name images from other repositories.
    const verified = named.success && shared && point && distanceMeters(place.coordinates, point) <= 150 ? { file: named.data, shared } : null
    this.put(this.articles, key, verified)
    return verified
  }
  async enrich(places: Attraction[], remainingDeadline = this.now() + 3000, report: (value: PhotoDiagnostic) => void = () => {}, mode: 'batch' | 'card' = 'batch'): Promise<Attraction[]> {
    if (places.length > 80 || this.busy || this.now() >= remainingDeadline) { report({ status: 'metadata_unavailable', reason: this.busy ? 'busy' : 'deadline' }); return places }
    this.busy = true
    const card = mode === 'card' && places.length === 1
    const deadline = Math.min(remainingDeadline, this.now() + (card ? 8000 : 3000)), requestLimit = card ? 3500 : 1800
    let diagnostic: PhotoDiagnostic | undefined
    const note = (value: PhotoDiagnostic) => {
      if (!diagnostic || (value.status === 'metadata_unavailable' && diagnostic.status !== 'metadata_unavailable')) diagnostic = value
    }
    try {
      // Resolve an exact, source-linked English Wikipedia article to its entity.
      // This follows page normalization/redirect metadata, never a name search.
      const titles = [...new Set(places.filter(place => !place.wikidata && !place.commonsFile && place.wikipedia).map(place => place.wikipedia!))].sort(compareText)
      const absentTitles = titles.filter(title => !this.get(this.wikipedia, title))
      for (let start = 0; start < absentTitles.length && this.now() < deadline; start += 50) {
        const batch = absentTitles.slice(start, start + 50)
        const raw = await this.request('en.wikipedia.org', { action: 'query', titles: batch.join('|'), prop: 'pageprops', ppprop: 'wikibase_item', redirects: '1' }, deadline, note, requestLimit)
        const parsed = z.object({ query: z.object({
          normalized: z.array(z.object({ from: z.string(), to: z.string() })).optional(),
          redirects: z.array(z.object({ from: z.string(), to: z.string() })).optional(),
          pages: z.array(z.object({ title: z.string(), pageprops: z.object({ wikibase_item: wikidataIdSchema.optional() }).optional() })),
        }) }).safeParse(raw)
        if (!parsed.success) { note({ status: 'metadata_unavailable', reason: 'invalid_response', stage: 'wikipedia' }); break }
        for (const title of batch) {
          let target = title
          const links = [...(parsed.data.query.normalized ?? []), ...(parsed.data.query.redirects ?? [])]
          for (let step = 0; step < 5; step++) { const link = links.find(link => link.from === target); if (!link) break; target = link.to }
          this.put(this.wikipedia, title, parsed.data.query.pages.find(page => page.title === target)?.pageprops?.wikibase_item ?? null)
        }
      }
      places = places.map(place => !place.wikidata && place.wikipedia && this.get(this.wikipedia, place.wikipedia)?.value
        ? { ...place, wikidata: this.get(this.wikipedia, place.wikipedia)!.value! } : place)
      const ids = [...new Set(places.filter(place => !place.commonsFile).flatMap(place => place.wikidata ? [place.wikidata] : []))].sort(compareText)
      const missing = ids.filter(id => !this.get(this.entities, id))
      // At most 80 venues: two entity batches and two file batches, no retries.
      for (let start = 0; start < missing.length && this.now() < deadline; start += 50) {
        const batch = missing.slice(start, start + 50)
        const parsed = entitiesSchema.safeParse(await this.request('www.wikidata.org', { action: 'wbgetentities', ids: batch.join('|'), props: 'claims' }, deadline, note, requestLimit))
        if (!parsed.success) { note({ status: 'metadata_unavailable', reason: 'invalid_response', stage: 'wikidata' }); break }
        for (const id of batch) {
          const entity = entitySchema.safeParse(parsed.data.entities[id])
          const images = (entity.success ? entity.data.claims?.P18 ?? [] : []).flatMap(raw => {
            const image = imageClaimSchema.safeParse(raw)
            return image.success && image.data.rank !== 'deprecated' ? [image.data] : []
          })
            .sort((a, b) => Number(b.rank === 'preferred') - Number(a.rank === 'preferred') || compareText(a.mainsnak.datavalue.value, b.mainsnak.datavalue.value))
          const file = images.map(image => commonsFileSchema.safeParse(`File:${image.mainsnak.datavalue.value}`)).find(value => value.success)
          this.put(this.entities, id, file?.success ? file.data : null)
        }
      }
      const fileFor = (place: Attraction) => place.commonsFile ?? (place.wikidata ? this.get(this.entities, place.wikidata)?.value : null)
      const files = [...new Set(places.flatMap(place => fileFor(place) ? [fileFor(place)!] : []))].sort(compareText)
      const loadFiles = async (files: string[]) => {
        const absent = files.filter(file => !this.get(this.files, file))
        for (let start = 0; start < absent.length && this.now() < deadline; start += 50) {
          const batch = absent.slice(start, start + 50)
          const parsed = filesSchema.safeParse(await this.request('commons.wikimedia.org', { action: 'query', titles: batch.join('|'), redirects: '1', prop: 'imageinfo',
            iiprop: 'url|mime|extmetadata', iiurlwidth: '640', iiextmetadatafilter: 'Artist|LicenseShortName|LicenseUrl|Restrictions|Copyrighted|UsageTerms' }, deadline, note, requestLimit))
          if (!parsed.success) { note({ status: 'metadata_unavailable', reason: 'invalid_response', stage: 'commons' }); break }
          const pages = parsed.data.query.pages.flatMap(raw => { const page = fileSchema.safeParse(raw); return page.success ? [page.data] : [] })
          for (const file of batch) {
            let target = file
            const links = [...(parsed.data.query.normalized ?? []), ...(parsed.data.query.redirects ?? [])]
            for (let step = 0; step < 5; step++) { const link = links.find(link => link.from === target); if (!link) break; target = link.to }
            const page = pages.find(page => page.title.replace(/_/gu, ' ') === target.replace(/_/gu, ' ')), info = page?.imageinfo?.[0]
            let photo: Photo | null = null
            if (info && ['image/jpeg', 'image/png', 'image/webp'].includes(info.mime) && !info.extmetadata.Restrictions?.value) {
              const license = info.extmetadata.LicenseShortName?.value as Photo['license']
              const expected = licenseUrls[license], supplied = info.extmetadata.LicenseUrl?.value?.replace(/^http:/u, 'https:').replace(/\/$/u, '')
              // Public-domain dedications need no licence URL. Require both explicit
              // machine-readable declarations before using the canonical status link.
              const publicDomain = license === 'Public domain' && !supplied
                && info.extmetadata.Copyrighted?.value.toLowerCase() === 'false' && info.extmetadata.UsageTerms?.value === 'Public domain'
              // All other licences require their matching URL. Metadata HTML becomes
              // plain credit text, never markup.
              if (expected && (supplied === expected.replace(/\/$/u, '') || publicDomain)) {
                const value = attractionPhotoSchema.safeParse({ url: info.thumburl, pageUrl: info.descriptionurl,
                  author: metadataText(info.extmetadata.Artist?.value ?? ''), license, licenseUrl: expected })
                if (value.success) photo = value.data
              }
            }
            if (info && !photo) note({ status: 'metadata_rejected', stage: 'commons' })
            this.put(this.files, file, photo)
          }
        }
      }
      await loadFiles(files)
      const existing = card ? fileFor(places[0]) : null
      if (card && !places[0].photo && !(existing && this.get(this.files, existing)?.value)
        && diagnostic?.status !== 'metadata_unavailable' && this.now() < deadline && !this.cooldownSeconds()) {
        const article = await this.verifiedArticleFile(places[0], deadline, note, requestLimit)
        if (article) {
          await loadFiles([article.file])
          const photo = this.get(this.files, article.file)?.value, resolved = sourceCommonsFile(photo?.url)
          // File aliases are legitimate only when Commons resolves the requested
          // article image to the exact file identified by its shared thumbnail.
          if (photo && resolved?.replace(/_/gu, ' ') === article.shared.replace(/_/gu, ' ')) places = [{ ...places[0], commonsFile: article.file }]
          else if (photo) note({ status: 'metadata_rejected', stage: 'commons' })
        }
      }
      const enriched = places.map(place => {
        const file = fileFor(place), photo = file ? this.get(this.files, file)?.value : null
        return photo ? { ...place, photo } : place
      })
      report(enriched.some(place => place.photo) ? { status: 'available' } : diagnostic ?? { status: this.now() >= deadline ? 'metadata_unavailable'
        : places.some(place => place.wikidata || place.wikipedia || place.commonsFile) ? 'no_image' : 'no_reference' })
      return enriched
    } finally { this.busy = false }
  }
}
