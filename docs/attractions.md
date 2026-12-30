# Named attractions — SCRUM-14

Tracked in [SCRUM-14](https://richiepee0.atlassian.net/jira/browse/SCRUM-14), implementing planning reference B09 and the relevant B07 unit/freshness behavior. Depends on the merged location/search work (SCRUM-10/SCRUM-11). References FR-08, FR-10 and E2E-09/E2E-10/E2E-12. Weather-based ranking (B10) is implemented separately in [SCRUM-15](recommendations.md); the one-time device-location interface is tracked in [SCRUM-16](device-location.md).

## Visitor behavior

Selecting a supported location starts its forecast and attractions. Nearby-city discovery waits for the visitor to open it, then waits for any active attraction query to settle. A responsive section below the forecast shows museums, parks, landmarks and zoos within 24,140.16 meters (15 miles), sorted by approximate straight-line distance in ordinary browsing. Things to do is open by default; opening Nearby cities hides it, and returning reuses loaded city data. SCRUM-15 can promote conservatively classified candidates using the selected forecast, with an explicit nearest-first override; it does not remove records or categories. ZIP-origin distance is identified as starting at a representative point. Each record shows its source-supplied name, category labels, distance, address when usable, destination map/directions links and a source-supplied HTTPS website link when usable. No photographs, ratings, hours, prices, availability or indoor/outdoor classification are invented.

Attractions, Museums, Parks, Landmarks and Zoos filter the already loaded list; a record can belong to multiple categories. Attractions contains unique venues under the SCRUM-18 identity rules, so category counts need not add up to its count. The initial six cards can be expanded six at a time without provider pagination or a new category request. SCRUM-19 adds Restaurants as a separately loaded category. Spas and Manicure & pedicure are paused. Venue photos and all media lookups are removed from this test project; activity cards are text-only. Shared units convert attraction distances alongside the selected/nearby weather. Only `cwe.units` persists; failed storage leaves session preferences usable. See [SCRUM-19 contracts and acceptance](venue-photos-and-self-care.md).

Initial loading, a successfully empty category, an unavailable category, partial discovery, total failure and a failed refresh retaining prior same-origin data have separate messages. Available attractions remain browsable if weather fails. Refreshing weather does not refresh attractions. Origin-specific query data stays in browser memory with a one-hour stale/retention policy and explicit manual refresh; focus/reconnect do not repeat discovery. Category changes make no requests. Obsolete frontend work is aborted; old device-origin attraction queries are removed after changing location. Expired descriptors are renewed at most once per request attempt through the existing endpoint without GPS, and a changed renewal origin is rejected.

## Contract and source handling

`POST /api/attractions` accepts only `{ "descriptor": "<signed origin>" }`. The Worker checks ordinary origin integrity/expiry, same-origin request rules, JSON media type, an 8 KiB body cap and a two-second read deadline before invoking the fixed coordinator. Caller URLs, coordinates and arbitrary categories are not accepted. Missing/disabled dependencies fail closed. Responses carry no-store headers, request ID, retrieval time, Geoapify/OSM attribution, limited coverage, partial status and unavailable categories. A total failure returns the existing sanitized error contract and Retry-After where applicable.

The fixed Geoapify `/v2/places` adapter requests each category once, with `conditions=named`, proximity bias, the fixed circle and `limit=20`/`offset=0`. Category mappings are:

| App category | Geoapify categories |
| --- | --- |
| Museums | `entertainment.museum` |
| Parks | `leisure.park` and returned descendants |
| Landmarks | `tourism.sights`, `tourism.attraction` and returned descendants |
| Zoos | `entertainment.zoo` and returned descendants |

The adapter validates feature count/shape, names, coordinates, supported country/state and returned categories, recomputes distance and reapplies the radius. Unnamed, unusable, unsupported or out-of-radius records are excluded. Optional malformed address/website metadata is omitted rather than invented. Raw category identifiers are retained for the reviewed candidate classifications described in SCRUM-15. Duplicate identities, nearby normalized names, and exact entity references are reconciled using the conservative deterministic rules in [SCRUM-18](consumer-planning.md). Matching names alone never establish venue identity. Contradictory provider identities are flagged as partial.

Each HTTPS fetch/body read has at most five seconds and the remaining discovery deadline, a 512 KiB streamed cap and manual redirect rejection. Responses are normalized before crossing RPC or the HTTP boundary. No raw provider exception, key or full request URL is exposed or logged.

Source-supplied website links require HTTPS and reject credentials, nonstandard ports, IP/local destinations and invalid URLs. Website ownership is not independently verified; the accessible label identifies the website as source-listed. Maps URLs use Google's documented fixed search/directions endpoints, `api=1`, and **only public attraction destination coordinates**. They never include selected/device origin, descriptors, Geoapify keys or Geoapify IDs used as Google IDs. No map iframe or background Google request is added. External anchors open separately with noreferrer/noopener. Opening an external link is a visitor action; the other site controls its own location requests and data handling.

## Shared budget, concurrency and deployment

All four category calls reserve from the existing `geoapify-geocoding-v1` instance and unchanged `budget-v1` counter: **100 Geoapify attempts per UTC day**, at least one second between starts, one provider request in flight, failed attempts charged and provider cooldowns persisted. Search, reverse lookup, nearby normalization and attractions therefore share one allowance. Four twenty-result category pages cost at most four application reservations; no paid plan, key, durable namespace or persistent location cache is introduced. Endpoint credits/account usage still require real dashboard reconciliation.

Nearby and attraction discovery can run concurrently. Their individual bounded provider steps enter an eight-slot FIFO inside the same coordinator. Queue wait and pacing count against the caller's deadline, and queued work that expires is never dispatched later. Overflow returns recoverable 429 guidance instead of accumulating unlimited work. Direct geocoding retains its existing rejection/pacing behavior. This is coordination of authorized requests, not a provider retry or an increase in allowances.

Attraction discovery starts a fifteen-second provider-work deadline after input validation. It attempts at most one page for each of four categories. A normal category failure permits the next category within that deadline; a provider 429 stops remaining calls and preserves previously retrieved places plus unavailable-category/retry metadata. No successful category produces a total-failure response just because another failed. If all attempted categories fail, a sanitized error is returned; successfully empty categories return empty data. Coverage is always labelled limited, because a bounded set of provider records does not prove exhaustive local coverage.

The existing incoming limit stays at thirty requests/minute. Search/selection, selected weather and automatic attractions use four incoming requests. Nearby discovery and up to five current cards add up to six only when opened. A nearby-card selection starts a new forecast and attractions; its nearby section starts closed. Outbound Geoapify/weather daily caps and weather pacing remain unchanged.

`ATTRACTIONS_LOOKUPS_ENABLED` is true for preview mode and false by default. Both the HTTP route and coordinator check the flag. The deployed preview host must receive the new RPC implementation before callers rely on it; no dashboard secret edit is required. Local builds, dry runs and CI do not establish live preview acceptance.

Official references reviewed: [Geoapify Places categories, conditions, paging and pricing](https://apidocs.geoapify.com/docs/places), [Google Maps URL construction](https://developers.google.com/maps/documentation/urls/get-started). The application choices and limits above are engineering policy rather than provider guarantees.

## Verification and remaining gates

Contract fixtures cover names, null/missing optional fields, multi-category records, duplicates, unsupported geography, distance/radius, fixed hosts/categories/limits, oversized/stalled provider responses, HTTP failures and throttling. API fixtures cover verified origins, ordinary expiry, missing dependencies, input restrictions and no-store/source metadata. Client/UI tests cover one-time renewal, local filtering/pagination, links without a personal origin, unit/storage failures, empty versus unavailable categories, stale retention, cancellation, manual refresh and Retry-After.

Built workerd tests use actual cross-Worker RPC and SQLite while intercepting provider HTTP. They run nearby and attractions concurrently, verify shared pacing, preserve partial categories, and prove an attraction 429 also blocks search across restart. Chromium tests cover a 320px layout, keyboard filters, links, unit consistency, refresh failure and city switching. These controlled tests spend no real provider credits and do not measure nationwide quality or production CPU/latency.

**Owner-accepted preview:** the merged SCRUM-14 interface was deployed and the owner reported that named attractions looked good. Bounded Newark checks confirmed named museums, parks and landmarks, local filters, units and city switching. The duplicate Liberty State Park Interpretive Center report is handled by the SCRUM-18 name/proximity rules; deployed real-data acceptance remains required. This does not validate the new SCRUM-15 recommendations.

**Remaining release checks:** usable major/smaller-town samples; dense/border/Alaska/Hawaii/DC data quality; native limiter behavior for a full journey; provider-account meter reconciliation; representative uncached latency and CPU profiling. Do not mark these as passed from fixture tests or deployment dry runs.

## Jira description

As a visitor, I want to browse named museums, parks, landmarks and zoos near my selected location so that I can find places to visit. Show usable place information and approximate distances, allow local category filtering, and keep available sections usable when a provider category or weather request fails.

## Acceptance criteria

1. Discover named museums, parks, landmarks and zoos within fifteen miles of a supported selected origin using four bounded, runtime-validated category requests.
2. Exclude unusable, unnamed, unsupported and out-of-radius records. Deduplicate by provider identity while retaining category and attribution metadata.
3. Display source-supplied name/category, approximate straight-line distance, address when available and usable information/map/directions links. Do not invent hours, photos, prices, ratings or availability.
4. Filter and reveal additional loaded results locally, including multi-category records, without refetching. Apply shared miles/kilometers consistently and persist only unit preference.
5. Distinguish loading, empty, unavailable-category, partial and total failure states. Keep attractions usable when weather fails and retain labelled same-origin data after refresh failure.
6. Switch dependent origins correctly, cancel obsolete frontend requests and renew an expired location at most once without another GPS prompt.
7. Enforce the existing shared quota, pacing/cooldowns, bounded coordination and deadline; keep credentials server-side and precise origin data out of URLs, logs and persistent storage.
8. Pass contract, interface, built-runtime and Chromium checks, then record live preview and major/smaller-location acceptance separately before closing the story.


SCRUM-18 adds optional exact-reference Wikimedia enrichment within the remaining discovery deadline, with image credits and labelled illustration fallbacks. See [consumer planning](consumer-planning.md) for metadata cache, network bounds, licensing and privacy behavior.
