# Venue photos, dining and self-care — SCRUM-19

[Jira story](https://richiepee0.atlassian.net/jira/browse/SCRUM-19)

**Current scope:** the owner deferred spas and manicure/pedicure browsing after the live daily request cap was reached. These controls are hidden and both the API and coordinator reject new `spas`/`nails` category requests before provider work. Photo requests for a venue classified only in paused categories are also rejected. Legacy data schemas and adapter mappings remain readable for compatibility and possible later reactivation. This does not change the 100/day cap or repair real-photo coverage.

## Description

As a visitor choosing what to do nearby, I want real venue photos where a usable source exists, plus restaurants, so I can plan a meal or outing that fits my day and the forecast. Self-care browsing is deferred.

SCRUM-18 accepted photos only when the initial Places response already contained exact media references. Its live Newark check showed illustrations throughout. This story adds the missing exact **Place Details** lookup and an exact English Wikipedia article → Wikidata → Commons path. The presence of pictures on the wider web still does not guarantee an attributable photo through these sources. There is no general image search or scraping of Google/venue websites, and no paid provider or new key is enabled.

## Consumer behaviour

The initial **Attractions** list remains museums, parks, landmarks and zoos. **Restaurants** loads its own bounded results when selected; returning to a loaded category reuses its in-memory data. Spas and manicure/pedicure browsing are absent from the active interface. These categories were never automatically loaded on city selection; pausing them avoids their optional searches and photo lookups but does not explain all request use. Photo details and nearby-city verification also consume the shared allowance. Counts belong to the displayed list, with no fabricated zero count on unrequested categories. Shared units, six-card pagination, deterministic venue reconciliation and destination links remain.

| Choice | Status | Fixed provider query | Consumer interpretation |
| --- | --- | --- | --- |
| Restaurants | Active | `catering.restaurant` | A possible indoor meal; confirm seating, hours and reservations |
| Spas | Deferred | `service.beauty.spa,leisure.spa` | Retained adapter mapping; no active discovery |
| Manicure & pedicure | Deferred | `service.beauty` with `name=nail` | Retained adapter mapping; no active discovery |

Nail results must have an explicit nail-service name or raw nail-service tag. A generic hairdresser is excluded. The bounded name query favours English “nail” names and can miss providers identified only by other names, languages or service tags. Finding a salon does not verify that both manicures and pedicures are available. No treatment, price, booking availability or indoor seating is invented.

Weather reasons use the same fresh three-hour forecast. Restaurant meals are **possible** indoor choices, not verified facilities. Conflicting/uncertain categories retain unconfirmed setting. Outdoor-friendly weather does not label a meal as inappropriate. Visitors receive the actual weather values and a reminder to confirm seating and hours. Classifiers for the deferred self-care categories remain in code for possible later use.

## Photo flow and limits

Only the currently rendered cards request photo enrichment. A tab serializes its requests and cancels queued work when cards disappear. Each request posts an existing signed origin and public place ID to `POST /api/attractions/photo`; neither location nor descriptor enters a URL. The same origin, content type, body-size, request-budget and no-store rules protect the route. Requests have no automatic retry, preserve shared cooldowns, and offer a manual retry on failure.

The coordinator accepts only a venue from its recent discovered public-place registry and checks that it is inside the verified origin's fifteen-mile radius. An unknown/evicted venue requires refreshing the list before looking up its photo. No caller-supplied URLs, source references or coordinates are accepted. One exact Geoapify `details` request may supply missing references. Returned details must match normalized name, state, nearby public point and any existing entity identity; unrelated records fail closed even if the provider canonicalizes the ID.

The Wikimedia host/type/author/license checks and visible credits remain. Both legacy `upload.wikimedia.org` image URLs and the current `thumb.wikimedia.org/wikipedia/commons/thumb/` URLs are accepted; arbitrary hosts, other wiki paths, credentials and URL parameters remain rejected. Commons title normalization and file redirects are followed through bounded API metadata, never arbitrary HTTP redirects. Exact English Wikipedia links can now supply a Wikidata entity, including provider article normalization/redirect metadata. There is no general text/image search or inference that an arbitrary nearby photo depicts this venue. A card whose linked references yield no image can also query its exact English Wikipedia title. That article must resolve through its own bounded normalization/redirect mapping, have primary Earth coordinates within 150 metres of the public venue, and name a free page image whose thumbnail identifies the same Commons file, allowing only aliases corroborated by Commons normalization/redirect metadata. Only then are Commons credits, type, URL and rights checked. Unrelated titles, missing/distant coordinates, local/fair-use Wikipedia images and conflicting filenames are rejected. Visitor coordinates are never sent to Wikipedia. Missing, unsupported or failed photos retain a clearly labelled illustration, venue information and directions. A failed lookup is labelled separately from absent photo coverage. Optional structured diagnostics distinguish absent references, no image, rejected metadata and temporarily unavailable metadata. Only an allowlisted stage and numeric HTTP status can accompany them; no upstream body, key, visitor coordinates or descriptor is exposed. The UI offers manual retry for transient media failure and exposes these safe states as DOM data attributes for live acceptance.

The public-place registry holds at most 512 records for one hour, with visitor-relative distance reset to zero. The photo cache holds at most 256 results: positive photos for 24 hours and confirmed empty results for fifteen minutes. Transient metadata failures are not cached as absent photos. A separate bounded cache retains at most 256 identity-verified public details records for one hour, so manually retrying media does not repeat a charged detail lookup. Media cooldown is checked before new detail work. Concurrent requests for one ID coalesce. These caches are memory-only and contain public venue metadata, not visitor origins, descriptors or identity. Existing metadata caches remain bounded. Opportunistic list media work lasts at most three seconds. An individual card has a separate eight-second media deadline and 3.5-second per-request timeout, so cold upstream metadata does not have to fit inside the list budget. Work remains at most six opportunistic batch calls (two Wikipedia, two Wikidata, two Commons). A card may add one exact-title article query and one Commons query inside the same eight-second total deadline, no retries, and can be skipped during concurrent enrichment. No full images are stored by the Worker.

The shared **100 Geoapify attempts per UTC day** cap, persistent accounting, one-second spacing and provider cooldowns remain unchanged. Default discovery uses up to four calls; selecting Restaurants uses one. A newly rendered card can add one charged details call when exact source references and cached verified details are absent, so six fresh unreferenced cards can add up to six calls. A source-linked venue goes directly to Wikimedia and spends no Geoapify detail attempt. Wikimedia calls use their separate bounded metadata path. Image work is separate from list/weather responses and failures do not remove places. Photo cache/coalescing keys include public venue name, state, point and entity identity so a changed provider record cannot reuse an unrelated cached image.

## Acceptance criteria

1. Selecting Restaurants loads named, validated US venues within fifteen miles, with accurate bounded/empty/failed states. Initial attraction loading does not request this category.
2. Keep Spas and Manicure & pedicure controls absent. Reject new paused-category requests before provider work, including photo lookups for venues classified only in paused categories; preserve legacy response compatibility.
3. Reconcile venues deterministically before counts, sorting and pagination. Reusing a loaded category, local units or sorting makes no category discovery request.
4. Explain each category's potential weather relationship from the same fresh forecast, including unavailable/uncertain conditions. Keep restaurant seating unverified unless source evidence supports it.
5. Resolve an exact known venue through Place Details and source-linked Wikipedia/Wikidata/Commons; display a correct image with credits when usable. Wrong-venue details, unsupported sources and invalid rights metadata must not produce a photo.
6. Render the list before photo work finishes. Serialize/cancel browser requests, coalesce/cache public results, honour the existing daily cap/cooldowns, and retain labelled fallbacks and actions on failure.
7. Validate the new route's origin, descriptor, request shape, nearby venue membership, no-store and RPC behaviour. Keep location-bearing data out of URLs, logs and persistent storage.
8. Pass contract/interface, runtime/RPC, lint/types/build, preview dry run and three-engine browser/accessibility checks. Inspect mobile screenshots. Separately verify **real venue photos** and the new categories after deployment before marking the story Done.

## Live acceptance gate

Controlled fixtures prove the lookup, matching, licence handling, cache and image UI; their fixture images are not proof of real photo coverage. Live Newark returned 65 attractions and 20 restaurants after PR #16, but the six checked park cards still displayed illustrations and the shared cap then blocked further provider checks. Real-photo acceptance remains open; deferred self-care results are no longer a release gate. If source coverage still leaves most cards as illustrations, record that finding and evaluate a dedicated place-photo provider with its cost/terms before claiming broad photo coverage.

Official references: [Places categories and name filter](https://apidocs.geoapify.com/docs/places), [Place Details and wiki/media fields](https://apidocs.geoapify.com/docs/place-details/), [MediaWiki page properties](https://www.mediawiki.org/wiki/API:Pageprops), [Commons image metadata](https://commons.wikimedia.org/wiki/Commons:Machine-readable_data).

## Thumbnail compatibility follow-up

The renewed-allowance Newark test still showed six museum illustrations. Investigation found the validator accepted only the old Wikimedia upload domain even though Wikimedia announced the thumbnail domain migration in August 2026. The follow-up accepts the precise current thumbnail path, resolves Commons file redirects, preserves provider failure diagnostics and avoids repeated paid details during a media outage. Regression fixtures now use the current host through real Worker RPC and the phone browser flow. This establishes compatibility; a deployed real-photo check remains required.

Primary references: [Wikimedia thumbnail-domain announcement](https://diff.wikimedia.org/2026/08/31/tech-news-2026-issue-36/), [MediaWiki title redirects](https://www.mediawiki.org/wiki/API:Query#Resolving_redirects).

## Live metadata follow-up

After PR #18 deployed, Newark returned 65 attractions and the six checked museums still had no real photos. New Jersey Historical Society and Newark Museum failed at Wikidata without an HTTP status; three other venues had no source reference. Liberty Hall also showed a lookup failure; its failure stage was not recorded. A single cached Newark retry required refreshing the public-place registry. This does not prove the absence of reusable photos or an upstream access denial. The follow-up distinguishes timeout, network, HTTP and invalid-response failures without exposing upstream body/error text, gives asynchronous card metadata its own bounded deadline, and avoids paid details when an exact reference is already present. Real-photo acceptance remains open.

The native workerd regression then identified a concrete invocation defect: the media client stored native `fetch` on its instance and invoked it with the wrong receiver. Test dispatch instrumentation had bound native fetch globally, masking that defect. Preserving the original receiver in the test reproduces failed image enrichment; wrapping the application fetch call fixes it. The runtime suite now retains native receiver checks.

Commons public-domain media without a license URL is accepted only when its exact-venue file metadata explicitly declares both `Copyrighted=False` and `UsageTerms=Public domain`, with `LicenseShortName=Public domain`, valid author/type/URL and no restrictions. The canonical public-domain status link accompanies the file source and author. A conflicting supplied rights URL still fails closed. This covers copyright-holder dedications such as the museum's Wikidata-linked exterior image without inventing permission for unknown rights.

Sources: [Workers native fetch receiver requirements](https://developers.cloudflare.com/workers/observability/errors/#illegal-invocation-errors), [Commons machine-readable metadata](https://commons.wikimedia.org/wiki/Commons:Machine-readable_data), [Newark Museum exact-entity photo and dedication](https://commons.wikimedia.org/wiki/File:Newark_Museum_jeh.JPG).

## Coordinate-verified article fallback

After PR #19 deployed, the six Newark museum lookups completed: three returned `no_image` and three `no_reference`; none displayed a photograph. This confirms the fetch defect was repaired but does not establish coverage. The next correction adds the exact-article fallback described above, preserving the existing origin/venue membership checks, limits, rights validation and cooldowns. It adds no Geoapify attempts. A bounded 256-entry memory cache of verified article filenames is keyed by public venue name, state and point, with 24-hour positive and one-hour negative metadata TTLs. No visitor origin, descriptor or identity enters that cache or the outgoing Wikipedia query. Fallback is skipped after transient provider failure or throttling.

References: [PageImages free image/name API](https://www.mediawiki.org/wiki/Extension:PageImages), [GeoData coordinates API](https://www.mediawiki.org/wiki/Extension:GeoData#API).
