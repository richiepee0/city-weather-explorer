# City Weather Explorer — demo summary

[Live demo](https://city-weather-explorer-preview.richiepee94.workers.dev/) · [Project README](../README.md)

## Project pitch

City Weather Explorer helps someone turn a forecast into a plan. It combines US city, ZIP and optional device-location search with weather, named local places and explanations of how those places fit the next few forecast hours. Visitors can compare nearby cities, browse attractions or restaurants, and open directions without creating an account.

The finished MVP keeps **weather and Things to do automatic**, with **Nearby cities on demand**. It is a noncommercial test/portfolio project hosted on Cloudflare Workers.

## Short introduction to say aloud

> A weather app tells us the forecast. This project connects that forecast to places we might visit. After selecting a location, I can see the weather and nearby activities with an explanation for each suggestion. If I want to look further, I can open nearby-city comparisons. The app keeps that extra discovery work optional so the first load uses fewer provider requests.

## A three-minute walkthrough

Allow provider loading to finish between steps; the timing is a guide.

| Step | Show | Explain |
| --- | --- | --- |
| 1. Choose a location | Search **Newark, NJ** or **07102** and select the result | US city/ZIP search; device location is optional |
| 2. Read the forecast | Current conditions, model/retrieval times and the hourly strip | One selected forecast supplies both the weather view and activity suggestions |
| 3. Make a plan | The automatically loaded Things to do cards and a **Why this fits** explanation | Ordering uses three hourly samples, documented rules and conservative place categories; the result changes with the actual forecast |
| 4. Browse locally | Choose **Museums**, **Parks**, **Landmarks** or **Zoos**, then try **Nearest first** or reveal more cards | Filters, order and pagination reuse loaded results; venue identity rules reconcile duplicates |
| 5. Look further | Open **Nearby cities** and wait for its list and weather cards | Nearby work starts only when requested and waits for an unfinished place query; results are verified, bounded and sorted by straight-line distance |
| 6. Return and expand | Return to **Things to do**, toggle °F/°C, then expand **Seven-day outlook** | City results are reused in memory; units convert locally, and the daily outlook stays optional |

Optional additions:

- Select **Restaurants** to demonstrate an on-demand dining category, available venue links and weather explanations.
- Choose **Explore** on a nearby city to change the selected forecast and activity origin.
- Demonstrate **Use my location** only when the browser/device permits it. City and ZIP search remain the fallback.

Do not present weather suitability as proof that a venue is open or that a visit is safe. Opening hours and facilities are not verified.

## What the project demonstrates

- A React/TypeScript interface connected to a same-origin Worker API through shared runtime-validated contracts.
- Signed location-reference verification, fixed provider endpoints and bounded request/response handling.
- Durable, shared provider-attempt accounting with pacing, cooldowns and no automatic discovery retries.
- Deterministic venue reconciliation and forecast-based ordering, with visible reasons and an ordinary distance-order fallback.
- Memory caching, cancellation, local unit conversion and deliberate on-demand loading.
- Reviewed pull requests, Jira-tracked scope decisions and automated contract, runtime, browser and accessibility checks.

## Accepted baseline and evidence

[PR #23](https://github.com/richiepee0/city-weather-explorer/pull/23), merged as `aba40bef494d7b3c602e3a0f5ad890c6f10023e8`, is the accepted application baseline. Its checks passed: **331 contract/interface tests, 21 native Worker/RPC tests and 93 Chromium/Firefox/WebKit browser/accessibility executions**. Both Cloudflare builds passed.

In the deployed Newark check, weather and **65 places** loaded automatically. Nearby cities started collapsed. Its first opening returned **Harrison, East Newark, Kearny, East Orange and Irvington**, with current weather on all five and no list refresh needed. Returning to Things to do restored the prior list. These counts and names describe that check, not a promised future result set.

The owner subsequently accepted the lightweight flow and reported passes for:

- Core journeys on phone and desktop.
- Slow connections, errors and API limits.
- Hosting configuration and documented limitations.

Automated fixture coverage, the deployed smoke journey and owner-reported acceptance are separate evidence. They do not certify nationwide provider quality, universal accessibility or production performance.

## Presenter notes and limitations

Use one city journey and reuse loaded results to conserve the shared demo allowance. The app caps Geoapify at **100 attempts per UTC day** and weather at **1,000 reserved attempts**; attempts can still count when a provider fails. Avoid repeated search/refresh loops.

If a search is incomplete or the allowance is exhausted, show the explanation and recovery controls rather than claiming there are no cities nearby. Provider results, availability and weather can change. Distances are straight-line estimates; daily weather summaries are calculated from hourly data.

The public link remains a **preview demo**. Default/production builds intentionally disable live provider access. Venue photos and media lookups were removed from the MVP; spas and nail salons are deferred. The app has no accounts or continuous location tracking and persists only a unit preference.

If a browser shows an older interface immediately after a deployment, refresh once. If device location is blocked or times out, use the city/ZIP path. These are useful recovery examples, not reasons to bypass browser permissions.

## Portfolio description

> City Weather Explorer is a US-focused React and TypeScript application that combines Open-Meteo forecasts with Geoapify location and place discovery. A Cloudflare Worker validates signed location references and coordinates shared provider budgets through Durable Objects. The interface explains deterministic weather-based suggestions, reconciles duplicate venues and loads nearby-city comparisons on demand. Delivery included Jira-based scope management, reviewed GitHub pull requests, native Worker/RPC tests and browser/accessibility coverage across three engines.
