# Nearby-city comparisons — SCRUM-13

Tracked in [SCRUM-13](https://richiepee0.atlassian.net/jira/browse/SCRUM-13), implementing planning reference B08 and the related B07 distance-unit/refresh behavior. Depends on SCRUM-10, SCRUM-11 and SCRUM-12; traces FR-06/FR-07 and E2E-06/E2E-09.

## Behavior

The selected forecast and Things to do start automatically. Nearby cities starts only when the visitor opens its button. If an attraction query is still running, it finishes before nearby discovery starts; one discovery section is displayed at a time. Closing a section unmounts its queries and card timers, and returning to loaded city data reuses the in-memory cache. Forecast and discovery stay in a single column on all screen sizes. Each of up to five cities has a city/state label, approximate straight-line distance, current temperature/condition, model time/retrieval time and independent loading/failure/refresh controls. One failed card leaves the others selectable. “Explore” uses its already issued city descriptor, switches the selected forecast and discovery origin, and focuses the new weather heading without a geocoding search. Nearby starts closed for the new selection.

Incomplete empty responses use the existing reason metadata to explain timeouts, service failures or limits. They never claim a completed empty search. An incomplete empty refresh retains a same-origin verified list with its original verification time; current weather remains independently labelled. No automatic discovery retry is added. See [lightweight loading](lightweight-discovery.md).

The shared °F/°C control converts temperatures, wind and distances (mi/km) locally. Only `cwe.units` persists. ZIP-origin distances are identified as starting at an approximate representative point. Current-only card queries use the existing 15-minute visible-page weather policy. Nearby-list freshness is one hour in memory, with explicit manual refresh; focus/reconnect and weather refresh do not repeat discovery. Returning to a loaded list reuses it until manual refresh or cache eviction. This conservative discovery policy avoids repeating expensive normalization automatically.

## API and normalization

`POST /api/nearby-cities` accepts only `{ "descriptor": "<signed origin>" }`. It applies ordinary origin expiry, same-origin/media/schema checks, an 8 KiB/two-second body limit and the existing incoming limiter. Invalid input never initiates discovery. Responses use `no-store`; no origin, reference or coordinates enter browser URLs, application logs or persistent location storage. Each returned city has a signed city-origin selection usable by `/api/weather` and the same discovery route.

The existing fixed `geoapify-geocoding-v1` Durable Object performs discovery. It first reverse-resolves the selected point to a canonical city boundary, including city and ZIP selections: Places point IDs and geocoding boundary IDs are not interchangeable. Exact origin points are never entered in the public mapping cache.

Discovery requests supported populated-place categories (city, town, village, borough, township, municipality), at most two pages of twenty results, within 48,280.32 meters and with proximity ordering. Country/state checks are applied to results; provider filtering alone is not trusted. Candidate points are reverse-resolved with `type=city`. Ironbound-to-Newark and alternate point features therefore map to one city identity. The selected canonical city and duplicate canonical identities are removed. Distinct cities with the same name remain distinct. Distance is recomputed to each canonical representative point, the radius is reapplied, and the nearest five **verified candidates** are returned in distance order.

At most twelve uncached candidate reverse lookups are attempted. Public candidate-ID/point-to-city mappings use a bounded 500-entry, 24-hour memory cache inside the coordinator; it is advisory and resets with the instance. No shared response cache, location database or new durable namespace is introduced.

`coverageLimited` is always true: bounded candidate ordering does not prove nationwide or exhaustive nearest-city coverage, especially after representative-point normalization. Metadata also identifies malformed candidates, page/lookup/deadline limits, provider failures and throttling. Available verified cities survive later failures. Without a verified selected canonical city the API returns an error. Empty results say that no verified cities were available in the bounded results, without claiming none exist nearby.

## Budget and deployment

All discovery, normalization, ordinary search and reverse calls reserve against the **existing 100-attempt UTC-day Geoapify counter**, with at least one second between starts and one outbound request in flight. Counter key, object name, host Worker and stored cooldowns remain unchanged. Places pages are fixed at twenty results; [Geoapify pricing](https://www.geoapify.com/pricing-details/) lists one credit for that limit and one per reverse/geocoding request. The application cap is conservative policy, not an account-wide spending guarantee.

The shared approximate incoming limit remains thirty requests per minute on the same environment namespace and minute-scoped client identifier. Search/selection, full weather and automatic attractions total four incoming requests. Opening Nearby cities adds discovery and up to five current-card requests. Exploring a card starts the new forecast and attractions; nearby discovery waits for another explicit click. Thirty permits comparison journeys while the independent daily caps, provider pacing/cooldowns and bounded discovery continue to control upstream use. Verify the native limiter and a full city-switch journey on the deployed preview; CI's limiter fixtures are controlled and do not prove native platform accuracy.

Worst-case uncached discovery reserves up to fifteen calls: one selected-origin reverse, two Places pages and twelve candidate reverses; elapsed time may reduce this. Discovery has a 15-second provider-work deadline **after request validation**, including pacing; each fetch/body read has at most the remaining budget and never more than five seconds. This makes the body-read allowance explicit rather than implying the complete HTTP request has a 15-second wall-clock cap. No automatic provider retry is added. A provider 429 persists the same shared cooldown used by ordinary geocoding; partial responses carry retry guidance.

The browser serializes weather requests from this tab and spaces current-card calls 1.1 seconds after prior work completes. Aborted queued work never dispatches. This avoids an initial five-card burst against the existing single-flight weather coordinator; other visitors can still encounter its honest shared limits. Selected full weather costs two provider attempts and each current-only card costs one: at most seven Open-Meteo HTTP attempts per refresh cycle, all under the existing independent 1,000-attempt daily weather cap.

`NEARBY_LOOKUPS_ENABLED` is true only for preview builds, false by default, and checked in both the route and coordinator. No key, subscription, additional daily allowance or persistent cache is added. Deploy the preview host before relying on its new RPC method; default production remains disabled. Configuration and deployment dry-run checks do not establish deployed acceptance.

Official contracts reviewed during implementation: [Places categories, paging and spatial controls](https://apidocs.geoapify.com/docs/places), [city-level reverse geocoding](https://apidocs.geoapify.com/docs/geocoding/reverse-geocoding/).

## Verification and remaining gates

Fixtures cover canonical selected-city exclusion, Ironbound/point-versus-boundary identities, same-name distinct cities, duplicate points, recomputed radius, caps, cache expiry, sparse results, partial failures, deadline and Alaska/Hawaii/DC time zones. The Places adapter checks Canadian/Mexican/territory/neighborhood rejection, input shapes, response limits, redirects, timeouts and 429s. API tests cover signed selections, ordinary expiry, missing dependencies and same-origin boundaries. UI tests cover isolated card failure, shared units, stale-list retention and old-origin cancellation. The Chromium journey covers keyboard city switching, 320px layout, current-only requests and preference-only storage. Built workerd tests exercise actual RPC/SQLite accounting and a Places cooldown surviving restart; provider HTTP is intercepted.

On December 21, 2026 a live preview Newark, NJ selection displayed five current-weather cards: Harrison (1.1 mi), East Newark (1.2 mi), Kearny (2.7 mi), East Orange (3.0 mi) and Irvington (3.0 mi). Weather loaded for all five, with the bounded-coverage message visible. The owner confirmed the displayed result. This is one deployed smoke journey, not proof of nationwide completeness or every acceptance scenario.

The full deployed city-switch journey, dense/rural/border/Alaska/Hawaii/DC provider quality, account-meter reconciliation, uncached normalization latency and representative CPU profiling remain pending. Do not mark those passed from synthetic fixtures or dry runs. GPS UI remains later work; SCRUM-14 implements attraction browsing separately. No claim that all release gates are complete is made here.

SCRUM-14 shares nearby/attraction provider steps through a bounded eight-slot FIFO in the same existing coordinator. Queue wait and pacing count toward each step's deadline; expired queued work never dispatches. This avoids initial section-load collisions without increasing the daily allowance or adding provider retries. See [attraction coordination and limits](attractions.md).

On December 29, 2026 a live Newark selection loaded weather and 65 attractions but returned no verified nearby cities. A regression fixture reproduced an empty partial result when a four-second attraction lookup plus required pacing exhausted a nearby step's five-second queue window. Nearby steps now pass the remaining fifteen-second discovery budget to the shared queue; the coordinator still limits each dispatched provider fetch/body read to five seconds. The daily allowance, one-second settlement pacing, queue size, resolution/page limits and no-retry policy are unchanged. This fixes the reproduced early queue expiry; deployed nearby acceptance must be repeated after this change and provider coverage remains bounded.

## Jira acceptance checklist

- Discover up to five verified distinct supported cities within 30 miles of the selected origin.
- Normalize point/neighborhood candidates to canonical city identity; exclude the selected city and duplicates, then recompute/filter/sort canonical distances.
- Enforce two 20-result pages, twelve candidate resolutions, the provider-work deadline, shared quotas and persisted cooldowns; expose limited coverage and partial results.
- Show independently recoverable current-weather cards, local time/retrieval metadata, straight-line distance and consistent units.
- Switch all dependent origins through a card selection and cancel obsolete frontend work without further GPS/search.
- Pass contract, interface, built-runtime and Chromium checks; record actual deployed/provider-quality acceptance separately.
