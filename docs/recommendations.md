# Forecast attraction suggestions — SCRUM-15

Tracked in [SCRUM-15](https://richiepee0.atlassian.net/jira/browse/SCRUM-15), implementing B10 after selected weather (SCRUM-12) and named attractions (SCRUM-14). Ranking is deterministic and local; no AI service or additional discovery/weather request is used.

## Description for Jira

As a visitor, I want nearby attractions ordered using the selected location's next three displayed hourly forecasts, with a clear explanation, so I can consider options suited to the forecast while continuing to browse every category.

## Forecast window and rules

The window is exactly the first three UTC hourly instants shown in the selected location's next-24-hours view, anchored to the weather retrieval time and labelled with that location's IANA time zone and local date. It is not an unlabelled rolling three-hour period. At 10:25 retrieval the samples are 11:00, 12:00 and 13:00. At an exact hourly retrieval that hour is included. UTC instants retain repeated autumn hours and skip nonexistent spring hours; labels include the local zone abbreviation. A fresh result can be up to fifteen minutes old.

Each of the three samples must exist exactly once and have a precipitation probability, hourly feels-like temperature, wind speed and recognized WMO condition code. Wrong time zones, missing/gapped/duplicate samples, unknown condition codes, current-only responses, forecast-section failures, failed refreshes and weather at least fifteen minutes old disable suggestions. Missing current conditions or measurements outside this window do not disable otherwise complete forecast advice. An expiry timer pauses while hidden and immediately checks age on return; it makes no requests.

| Condition within the three samples | Preference |
| --- | --- |
| Peak hourly precipitation chance **at least 50%** | Indoor candidates |
| Minimum hourly feels-like **at most 40°F** (about 4.44°C, compared without rounding) | Indoor candidates |
| Maximum hourly feels-like **at least 90°F** (about 32.22°C, compared without rounding) | Indoor candidates |
| Snow/freezing precipitation: codes **56, 57, 66, 67, 71, 73, 75, 77, 85, 86** | Indoor candidates |
| Thunderstorms: codes **95, 96, 99** | Indoor candidates |
| Peak wind at least **10 m/s** (about 22 mph; app comfort heuristic, not a warning threshold) | Indoor candidates |
| No indoor trigger and all three codes are **0–3** (clear through overcast) | Outdoor candidates |
| Other recognized conditions, such as fog or low-probability drizzle | No preference; nearest first |

The existing precipitation/temperature thresholds come from the reviewed architecture; SCRUM-18 adds the explicitly documented wind comfort heuristic. Freezing drizzle/rain are explicitly included with snow in the adverse-precipitation group. Outdoor preference additionally requires clear/cloudy codes throughout; it is not inferred merely from the absence of an indoor trigger. WMO identifiers are explicit sets, never compared as numeric severity. All triggered reasons are displayed, including the actual peak chance and minimum/maximum apparent temperature in the chosen units. Chance is a peak hourly value, not a cumulative three-hour probability. Rules are general browsing guidance, not safety, comfort, opening-hours or facilities guarantees.

## Candidate classification and ordering

Positive classifications require compatible source and app categories; a generic Landmarks overlay is allowed. Names never establish a setting positively. The reviewed mapping is deliberately limited:

| Returned metadata | Candidate setting |
| --- | --- |
| App category Museums (optionally also Landmarks), with `entertainment.museum` or a descendant, without conflicting metadata | Possible indoor |
| App category Parks (optionally also Landmarks), with `leisure.park` or a descendant, without conflicting metadata | Possible outdoor |
| App category Zoos (optionally also Landmarks), with `entertainment.zoo` and no conflicting indoor/park sources | Usually outdoor visit |
| Conflicting specific app/source categories, standalone landmarks, absent/unrecognized source categories | Unclassified |
| Observatory/planetarium, nature/environmental/interpretive/visitor/arts center, open-air museum, garden, estate, village, battlefield, cemetery, conservatory, greenhouse or trail in the name | Unclassified |
| Museum with leisure/natural/camping or planetarium/zoo/aquarium/theme/activity-park sources; park with entertainment sources | Unclassified |

Source tags can be incomplete or wrong; a museum/park candidate is an inference, not independently verified facilities. Mixed and uncertain records remain in ordinary browsing without a recommendation claim. Opening hours and facilities remain unverified. SCRUM-18 reconciles duplicate venue records before ranking; its identity rules are independent of weather; photo lookups are no longer part of this test project.

Matching candidates sort first, then by approximate straight-line distance and stable provider ID. All other records remain available in distance order. No returned record, link, attribution or category is removed. Category filters and six-card pagination remain local. Visitors can choose **Nearest first** and switch back to **Weather suggestions**. If the forecast gives no preference or the active filter has no matching classified candidate, that filter uses ordinary distance order with an explanation. Unit changes convert explanation temperatures and distances without changing ranks or refetching.

## Integration and compatibility

One selected-location `useWeather` observer supplies both the weather view and recommendations; nearby current-only cards stay independent. The full weather POST opts into `hourlyFeelsLike: true`, adding `apparent_temperature` to its existing hourly provider request. The normalized optional nullable hourly field is `feelsLikeC`; missing values never borrow from current conditions. Legacy requests and responses retain their old strict hourly shape. The new field is tested through the built Worker and Durable Object RPC.

No provider attempt, quota increase, key, paid service, durable namespace, binding or new deployment flag is introduced. Full weather remains two reserved attempts, current-only one; the existing five-variable hourly call is below the existing ten-variable limit. Geoapify's 100-attempt daily allowance and Open-Meteo's 1,000-reserved-attempt allowance are unchanged. Origin verification, rate limiting, deadlines, response caps, cooldowns, cancellation and renewal remain in their existing layers. No location-bearing data, forecast or order preference is persisted; only `cwe.units` may be stored.

Official provider reference: [Open-Meteo hourly apparent temperature, Unix timestamps and WMO conditions](https://open-meteo.com/en/docs). Rules and conservative mappings above are application policy.

## Acceptance criteria

1. Use exactly three consecutive, complete hourly forecasts from the selected location's displayed forecast, with local dates/time-zone labels and DST-correct UTC instants.
2. Apply the inclusive precipitation/feels-like thresholds and explicit snow/freezing/thunderstorm code groups above; prefer outdoor candidates only under the documented moderate clear/cloudy conditions.
3. Classify only through the reviewed category rules, keeping observatories, mixed sites and uncertain records unclassified; do not invent facilities, hours or suitability guarantees.
4. Explain the actual forecast reasons and times and label candidates as inferred. Rank only returned places; retain all categories, links, local pagination and a nearest-first override.
5. Fall back to distance browsing on unavailable, failed, stale or incomplete weather, or when no matching classified place exists. Preserve ordinary attraction browsing and clearly labelled prior weather after refresh failure.
6. Reuse the selected weather query. Refresh-derived rankings and unit/filter/order changes must not create additional provider calls or increase existing budgets.
7. Keep location-bearing data in memory and URLs/logs/persistent storage free of it; persist only unit preference and retain cancellation/renewal/cooldown behavior.
8. Pass threshold, weather-code, classification, missing-data, local-time/DST, UI, built-runtime and Chromium checks. Record post-merge deployed acceptance separately before closing SCRUM-15.

## Validation status

Controlled tests cover rule boundaries, classification and full browsing fallback, request counts, legacy compatibility, DST/date labels and expiry/visibility behavior. GitHub CI also runs a narrow-screen Chromium journey. SCRUM-15 was merged and deployed in PR #12. A live Newark check confirmed the labelled three-hour window, cold-weather museum promotion, unclassified observatories/mixed sites, category/nearest controls and units. The owner verified the preview and marked SCRUM-15 Done. This acceptance does not establish SCRUM-16 device-location behavior. Nationwide category quality, provider-account reconciliation, native limiter behavior and representative uncached latency/CPU remain release checks.


SCRUM-18 adds an explanation on every card, including unmatched or unclassified places and unavailable/stale forecasts. Matching cards say why they fit; outdoor visits in adverse weather say to plan with care, while indoor venues remain alternatives during outdoor-friendly weather. Wind joins the same three-hour comfort rules. The generic Landmarks overlay no longer prevents a clearly categorized museum or zoo from being classified. See [consumer planning](consumer-planning.md).
