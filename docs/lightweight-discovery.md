# Lightweight discovery and incomplete results

The owner's selected scope is **weather and Things to do automatically; Nearby cities only when opened**. Restaurants remain an optional category and make no startup request. Spas, nails, photos, maps embeds and media providers remain absent.

## Loading and cost

- A new selection starts one full forecast API query and the existing bounded attraction query. Nearby code, discovery, city verification and current-weather cards do not start automatically.
- If the visitor opens Nearby cities during an attraction query, the existing query is kept mounted until it settles. Only then does nearby discovery start. This avoids competing automatic section loads in this tab; it does not promise an idle shared provider queue across all visitors.
- One discovery section is shown at a time. Closing it aborts unfinished browser requests and unmounts card refresh timers. Already dispatched Worker jobs retain their existing server-side deadlines; a browser abort is not a provider-side cancellation guarantee.
- Reopening fresh city results reuses the existing memory cache. Server cooldowns survive closing/reopening through cached error/result metadata; reopening a failed section does not automatically retry. Device-origin queries retain their stricter removal-on-unmount behavior. No new persistent location storage, automatic discovery retry, larger quota or longer provider deadline is added.
- Compared with the eager nearby path, an ordinary selection that never opens Nearby cities avoids up to fifteen Geoapify attempts and five current-card Open-Meteo attempts. The exact saving depends on cache hits, available candidates and provider latency. Existing daily caps remain 100 Geoapify attempts and 1,000 weather attempts.

Discovery modules and their styles are split from the home bundle. Things to do downloads when a location is selected; Nearby downloads when needed. A failed discovery-module download is contained within that section and leaves weather usable. This is deferred work, not a claim that downloading every feature has a smaller total byte count. Build measurements and CI results belong in the pull request.

## Honest nearby results

The existing `meta.partial` and `meta.reasons` distinguish deadline, provider failure, rate limiting and incomplete bounded verification from a completed empty result. Only a completed empty response uses the ordinary no-verified-cities message. A partial refresh with zero verified cities retains a previously verified list for the same query identity, with its original verification time clearly labelled. A genuine completed empty refresh replaces the old list. Requests still respect Retry-After and require an explicit refresh.

This change removes eager first-load contention by design. It does not establish the exact cause of every earlier live empty result or guarantee five cities from every bounded search. The now-distinct messages allow a remaining timeout or provider failure to be identified instead of presenting it as empty geography.

The deployed PR #23 check opened Nearby cities from a fresh Newark selection and returned Harrison, East Newark, Kearny, East Orange and Irvington on the first opening, with weather for all five and no list refresh. Weather and 65 attractions had loaded automatically, and returning to Things to do restored its prior list. The owner accepted the lightweight flow and subsequently reported passes for core phone/desktop journeys, slow connections/error/API-limit behavior, hosting and documented limitations. This completes the agreed test project acceptance; it is not a guarantee of exhaustive provider coverage or a separate production launch. See the [demo summary and evidence](demo-summary.md).

## Verification

Interface coverage checks automatic weather/places only, no closed-section requests, serialized opening during a pending place query, cancellation, cache reuse, incomplete-state copy, same-origin retained results and existing GPS/privacy behavior. Browser journeys check keyboard disclosure controls, delayed nearby module/request loading, incomplete refresh recovery, chunk-failure isolation, mobile layout and axe audits. Existing native Worker tests retain provider-budget coverage. CI uses intercepted providers; it does not certify live provider quality.
