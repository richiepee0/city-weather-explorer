# Venue photos, dining and self-care — SCRUM-19

[Jira story](https://richiepee0.atlassian.net/jira/browse/SCRUM-19)

## Description

As a visitor choosing what to do nearby, I want real venue photos where a usable source exists, plus restaurants, spas and nail salons, so I can plan a meal, outing or self-care visit that fits my day and the forecast.

SCRUM-18 accepted photos only when the initial Places response already contained exact media references. Its live Newark check showed illustrations throughout. This story adds the missing exact **Place Details** lookup and an exact English Wikipedia article → Wikidata → Commons path. The presence of pictures on the wider web still does not guarantee an attributable photo through these sources. There is no general image search or scraping of Google/venue websites, and no paid provider or new key is enabled.

## Consumer behaviour

The initial **Attractions** list remains museums, parks, landmarks and zoos. **Restaurants**, **Spas** and **Manicure & pedicure** each load their own bounded results when selected; returning to a loaded category reuses its in-memory data. This avoids charging three extra discovery calls before a visitor expresses an interest. Counts belong to the displayed list, with no fabricated zero count on unrequested categories. Shared units, six-card pagination, deterministic venue reconciliation and destination links remain.

| Choice | Fixed provider query | Consumer interpretation |
| --- | --- | --- |
| Restaurants | `catering.restaurant` | A possible indoor meal; confirm seating, hours and reservations |
| Spas | `service.beauty.spa,leisure.spa` | Beauty spas may be indoor alternatives; general baths/saunas have unconfirmed setting |
| Manicure & pedicure | `service.beauty` with `name=nail` | Nail salons; confirm which services and appointments are offered |

Nail results must have an explicit nail-service name or raw nail-service tag. A generic hairdresser is excluded. The bounded name query favours English “nail” names and can miss providers identified only by other names, languages or service tags. Finding a salon does not verify that both manicures and pedicures are available. No treatment, price, booking availability or indoor seating is invented.

Weather reasons use the same fresh three-hour forecast. Restaurant meals, ordinary beauty spas and nail visits are **possible** indoor choices, not verified facilities. Conflicting/uncertain categories retain unconfirmed setting. Outdoor-friendly weather does not label a meal or self-care visit as inappropriate. Visitors receive the actual weather values and a reminder to confirm services/facilities.

## Photo flow and limits

Only the currently rendered cards request photo enrichment. A tab serializes its requests and cancels queued work when cards disappear. Each request posts an existing signed origin and public place ID to `POST /api/attractions/photo`; neither location nor descriptor enters a URL. The same origin, content type, body-size, request-budget and no-store rules protect the route. Requests have no automatic retry, preserve shared cooldowns, and offer a manual retry on failure.

The coordinator accepts only a venue from its recent discovered public-place registry and checks that it is inside the verified origin's fifteen-mile radius. An unknown/evicted venue requires refreshing the list before looking up its photo. No caller-supplied URLs, source references or coordinates are accepted. One exact Geoapify `details` request may supply missing references. Returned details must match normalized name, state, nearby public point and any existing entity identity; unrelated records fail closed even if the provider canonicalizes the ID.

The existing Wikimedia host/type/author/license checks and visible credits remain. Exact English Wikipedia links can now supply a Wikidata entity, including provider article normalization/redirect metadata. There is no text or image search and no inference that a nearby photo depicts this venue. Missing, unsupported or failed photos retain a clearly labelled illustration, venue information and directions. A failed lookup is labelled separately from absent photo coverage.

The public-place registry holds at most 512 records for one hour, with visitor-relative distance reset to zero. The photo cache holds at most 256 results: positive photos for 24 hours and empty results for fifteen minutes. Concurrent requests for one ID coalesce. These caches are memory-only and contain public venue metadata, not visitor origins, descriptors or identity. Existing metadata caches remain bounded. Optional media work lasts at most three seconds, at most six batch calls (two Wikipedia, two Wikidata, two Commons), no retries, and can be skipped during concurrent enrichment. No full images are stored by the Worker.

The shared **100 Geoapify attempts per UTC day** cap, persistent accounting, one-second spacing and provider cooldowns remain unchanged. Default discovery uses up to four calls; selecting a new dining/self-care category uses one. A newly rendered card can add one charged details call if inline/cached photos are absent, including when basic source references did not produce a usable photo, so six fresh cards can add up to six calls. Wikimedia calls use their separate bounded metadata path. Image work is separate from list/weather responses and failures do not remove places. Photo cache/coalescing keys include public venue name, state, point and entity identity so a changed provider record cannot reuse an unrelated cached image.

## Acceptance criteria

1. Selecting Restaurants, Spas or Manicure & pedicure loads named, validated US venues within fifteen miles, with accurate bounded/empty/failed states. Initial attraction loading does not request those categories.
2. Exclude generic hairdressers from nail results and explain that service/appointment availability needs confirmation. Do not claim every beauty business provides manicures and pedicures.
3. Reconcile venues deterministically before counts, sorting and pagination. Reusing a loaded category, local units or sorting makes no category discovery request.
4. Explain each category's potential weather relationship from the same fresh forecast, including unavailable/uncertain conditions. Keep restaurant seating and spa facilities unverified unless source evidence supports them.
5. Resolve an exact known venue through Place Details and source-linked Wikipedia/Wikidata/Commons; display a correct image with credits when usable. Wrong-venue details, unsupported sources and invalid rights metadata must not produce a photo.
6. Render the list before photo work finishes. Serialize/cancel browser requests, coalesce/cache public results, honour the existing daily cap/cooldowns, and retain labelled fallbacks and actions on failure.
7. Validate the new route's origin, descriptor, request shape, nearby venue membership, no-store and RPC behaviour. Keep location-bearing data out of URLs, logs and persistent storage.
8. Pass contract/interface, runtime/RPC, lint/types/build, preview dry run and three-engine browser/accessibility checks. Inspect mobile screenshots. Separately verify **real venue photos** and the new categories after deployment before marking the story Done.

## Live acceptance gate

Controlled fixtures prove the lookup, matching, licence handling, cache and image UI; their fixture images are not proof of real photo coverage. The change remains incomplete for owner acceptance until live previews display a correctly matched credited real image and actual dining/self-care results. If source coverage still leaves most cards as illustrations, record that finding and evaluate a dedicated place-photo provider with its cost/terms before claiming broad photo coverage.

Official references: [Places categories and name filter](https://apidocs.geoapify.com/docs/places), [Place Details and wiki/media fields](https://apidocs.geoapify.com/docs/place-details/), [MediaWiki page properties](https://www.mediawiki.org/wiki/API:Pageprops), [Commons image metadata](https://commons.wikimedia.org/wiki/Commons:Machine-readable_data).
