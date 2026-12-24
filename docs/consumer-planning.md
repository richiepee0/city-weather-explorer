# Help visitors choose unique weather-suitable activities — SCRUM-18

Tracked in [SCRUM-18](https://richiepee0.atlassian.net/jira/browse/SCRUM-18). The owner passed the deployed SCRUM-17 phone test and reported repeated attractions, a long daily forecast, missing pictures and a need for clearer consumer value.

## Description for Jira

As someone deciding how to spend my day, I want a short list of distinct nearby places that fit the forecast, with understandable reasons and directions, so I can choose an activity without searching several apps.

The product answers **“Where could I go nearby, and why does it suit this weather?”** A native weather app already supplies conditions. The added value here is turning that forecast into a local plan: named venues, weather fit, category choices and destination links. This remains a browsing aid: admission, facilities and opening hours are not verified.

## Consumer experience

- City selection exposes **Things to do**, **Nearby cities** and **Weather** quick links with keyboard-focusable destinations.
- Current/hourly weather stays available; the **Seven-day outlook** button starts collapsed. Enter/Space/touch exposes the same calculated seven local days, without fetching again.
- Mobile reading and visual order is weather → activities → city comparison. Desktop keeps the comparison beside the primary content.
- Six distinct activity cards appear initially. Six more can be revealed locally. Category counts, ranking and pagination operate on the reconciled list.
- Museums, parks, landmarks and **Zoos** are supported. Zoo discovery uses Geoapify’s documented `entertainment.zoo` category.
- Every card explains its forecast relationship. Matching venues say **Why this fits**; outdoor visits in adverse weather say **Plan with care**, while museums in an outdoor-friendly window remain an **Indoor alternative**; unclear settings and incomplete/stale/failed forecasts say the fit is unconfirmed or unavailable. Filter/order/unit changes use the same data and make no provider request.

## Venue identity and consistent ranking

The same pure reconciler runs after discovery and at the frontend response boundary, so old responses with separate provider IDs also receive the fix. Inputs and outputs are bounded to eighty records, four category pages of twenty.

| Evidence | Treatment |
| --- | --- |
| Same provider ID, same state, points within 100 m, no conflicting entity IDs | One venue; merge metadata |
| Same provider ID with contradictory state, point or entity identity | Keep a deterministic representative, flag partial/invalid items |
| Same exact Wikidata entity, same state, points within 1 km | One venue, including source name aliases |
| Same normalized name and state, points within 150 m | One venue, unless both records have conflicting entity IDs |
| Same normalized name, state and formatted address, points within 1 km | One venue |
| Name alone, far-apart namesakes, distinct entities or different states | Keep separate |

Name normalization folds case, Unicode accents and punctuation, `&`/`and`, whitespace and a leading “the.” It does not invent aliases or use fuzzy name similarity. A group requires every member to match every other member; proximity chains cannot combine a long sequence of distinct sites. Category/source-category unions are sorted. Representatives use distance, fixed code-point ID ordering and a stable metadata tie break, independently of arrival order or runtime locale. Weather fit then distance then ID determines visible rank; no media lookup is involved in ranking.

The old live Newark UI was inspected on December 23, 2026. **Liberty State Park Interpretive Center** appeared twice at public destination points `(40.6983253, -74.0542917)` and `(40.6984561, -74.0540479)`, roughly 25 m apart, with different formatted addresses. A regression fixture uses these public points with synthetic IDs. Its new reconciliation has one result in either input order. This is a verified old-data example, not a claim that every future ambiguous provider duplicate is identifiable. Ambiguous records remain separate rather than silently deleting potentially distinct venues.

## Weather reasons

The same fresh, complete three-hour window drives ordering, the overview and each card. Existing precipitation, apparent-temperature, wintry and thunderstorm rules remain. Peak wind **at least 10 m/s** adds an indoor preference; this is an application comfort heuristic, not an official warning threshold. Missing wind data prevents a positive recommendation. Values convert locally with units.

A generic Landmarks overlay can coexist with an otherwise ordinary source-categorized museum, park or zoo. Conflicting specific settings remain unclassified, as do previously excluded observatories, environmental/interpretive centers and similar uncertain venues. Zoo visits are described as **usually outdoors**, without claiming verified indoor exhibits. The suggestions do not establish safe travel or replace local advisories.

## Text-only activities

Venue photos and their decorative fallbacks were removed at the owner's request for this test project. Cards retain their names, category labels, weather reasons, approximate distances, addresses and destination links. No image loading, missing-image message or photo retry control appears. No browser photo request, Place Details lookup or Wikimedia-family lookup runs. Source entity IDs remain only for duplicate reconciliation.

## Budget and compatibility

Four twenty-result category requests reserve through the existing shared Geoapify budget: **100 attempts per UTC day**, the same pacing, cooldown and queue controls, with failed attempts charged. The next Geoapify slot is persisted after the previous call settles, ensuring storage/dispatch latency cannot shorten the intended one-second separation; provider Retry-After cooldowns remain longer when required. A complete discovery can consume four reservations instead of three. No photo metadata or Place Details requests consume additional allowance. The existing provider flags control discovery; this change does not enable a paid plan or alter the daily allowance. Photo request/response fields and media references have been removed from the active contracts; source Wikidata IDs remain for venue identity. The response cap is eighty records and four unavailable categories.

## Acceptance criteria

1. Show the observed interpretive-center duplicate once, preserve category metadata and render the same unique order for reordered input. Keep distant namesakes and conflicting venues separate.
2. Calculate category counts, six-card pagination and weather ranking from the unique list. Repeated local filtering, sorting and unit changes retain deterministic results and make no provider request.
3. Explain the selected forecast relationship on every card, including why a museum/zoo fits or needs care, with real forecast values and honest uncertain/stale/failure messages.
4. Include named zoos within the same fifteen-mile radius through the existing validated/budgeted provider path; show empty/failed zoo states accurately.
5. Render text-only cards without images, category illustrations, photo states or credits. Preserve venue information and actions and make no photo lookup requests.
6. Keep the seven-day outlook collapsed initially, operable by touch/keyboard and correctly exposed through expanded/controlled states. Toggling must make no request and hiding must remove its contents from accessible navigation.
7. Make activities reachable by a quick link and place them before city comparisons on mobile, with readable desktop/mobile/enlarged layouts and no whole-page horizontal overflow.
8. Pass contract/interface, runtime, build, preview and three-engine browser/audit checks. Review saved screenshots, then record owner acceptance on the deployed preview, including the text-only cards and the real duplicate example. Keep actual screen-reader acceptance separate.

## Validation

Controlled tests cover observed/synthetic duplicate patterns and shuffled input, category union, namesake preservation, conflicting identity, zoo mapping/filtering, per-card weather reasons, forecast wind thresholds, collapsed daily forecasts, mobile section order, category request reuse and the absence of photo/provider work. Native Worker tests reject unexpected external hosts/paths and verify the retired endpoint's JSON 404. Browser fixtures verify text-only mobile planning and accessibility. Actual screen-reader acceptance remains separate.

References: [Geoapify Places](https://apidocs.geoapify.com/docs/places/), [current dining and deferred-feature scope](venue-photos-and-self-care.md).
