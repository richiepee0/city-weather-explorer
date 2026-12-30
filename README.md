# City Weather Explorer

**Find nearby places that fit the weather—and understand why they suit your day.**

City Weather Explorer combines US weather forecasts with local discovery. Visitors can compare nearby cities, browse named attractions and restaurants, and decide where to go.

[Open the live demo](https://city-weather-explorer-preview.richiepee94.workers.dev/) · [Demo walkthrough and project summary](docs/demo-summary.md) · [Development and deployment guide](docs/development.md)

## Project status

The agreed **test project MVP is complete and owner-accepted**. [PR #23](https://github.com/richiepee0/city-weather-explorer/pull/23) is the accepted application baseline.

The live application remains a budgeted, noncommercial **preview demo**. Acceptance of this test project does not mean a separate production launch or every production validation check has been completed.

## What you can do

- Search by US city or five-digit ZIP code, or explicitly choose **Use my location** for one-time device location.
- See current conditions, feels-like temperature, humidity, wind and the next 24 hours. Expand the **Seven-day outlook** when needed.
- Browse unique museums, parks, landmarks and zoos within approximately **15 miles**, with a weather explanation on each venue card.
- Choose **Restaurants** for dining results loaded only when selected.
- Open **Nearby cities** to compare up to five verified cities within approximately **30 miles**, including current weather and an Explore action.
- Switch °F/°C, filter categories, choose nearest-first ordering and reveal more loaded places without repeating discovery requests.

Venue cards include available addresses, destination map/directions links and source-listed websites. Distances are approximate straight-line estimates.

## The lightweight flow

After choosing a location, **weather and Things to do load automatically**. Nearby cities starts closed; its code, discovery and weather cards load only when opened. If a place query is still running, nearby discovery waits for it to finish. One discovery section is displayed at a time.

Fresh city results are reused in memory. Closing a section cancels unfinished browser requests and removes its card refresh timers; already dispatched server work remains subject to its existing deadline. Cooldowns survive section switches, and incomplete discovery is explained separately from a genuinely empty result.

The seven-day outlook starts collapsed. Venue photos, placeholders and media-provider lookups have been removed. Spa and nail-salon browsing remains deferred.

[Loading behavior and request savings](docs/lightweight-discovery.md)

## Try the demo

1. Open the [live preview](https://city-weather-explorer-preview.richiepee94.workers.dev/).
2. Search for **Newark, NJ** or **07102**, then select the matching location.
3. Read the weather and a venue's **Why this fits** explanation. Try a category or **Nearest first**.
4. Open **Nearby cities** and wait for verification and the individual weather cards.
5. Return to **Things to do**, or expand the **Seven-day outlook**.

Results depend on current provider data. A recent live Newark check returned Harrison, East Newark, Kearny, East Orange and Irvington on the first nearby opening, with weather for all five; this is an example, not a guaranteed result set. Device location is optional and depends on browser/device permissions.

## How it is built

| Layer | Tools and responsibility |
| --- | --- |
| Interface | React, TypeScript and CSS modules |
| Client data | TanStack Query for memory caching, cancellation and refresh coordination |
| Contracts | Shared Zod schemas and typed API responses |
| API | Same-origin Cloudflare Worker with signed location references and bounded provider access |
| Shared limits | SQLite-backed Cloudflare Durable Objects for reservation, pacing and cooldown state |
| Data | Geoapify for locations/places; Open-Meteo for weather |
| Verification | Vitest, native Worker/RPC tests, Playwright and axe across Chromium, Firefox and WebKit |

Weather suggestions use documented, deterministic rules over three hourly forecast samples and conservative venue-category classifications. No AI model or extra recommendation service is used.

## Run locally

Use **Node 24.24.0** from [.node-version](.node-version) and npm **11 or 12**.

```sh
git clone https://github.com/richiepee0/city-weather-explorer.git
cd city-weather-explorer
npm ci
npm run dev
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173). The default local build keeps live provider lookups disabled: the shell and health endpoint work without credentials, while data-dependent journeys require configured services. Use the hosted preview for the full live demo, or the controlled tests for repeatable local journeys.

See the [development guide](docs/development.md) for runtime flags, secrets, bindings, API contracts and deployment setup. Real keys belong in Worker secrets or an ignored local file, never in frontend variables or committed source.

## Validate changes

```sh
npm run check
npm run test:runtime
npx playwright install chromium firefox webkit
npm run test:e2e
npm run validate:preview
```

The first command runs lint, contract/interface tests, type checks and a production build. The runtime tests need that built Worker. The last command performs a preview build and deployment **dry run**; it does not publish.

For the accepted PR #23 baseline, **331 contract/interface tests, 21 native runtime tests and 93 browser/accessibility executions passed**, along with the build and Cloudflare checks. Automated tests use controlled provider responses and do not spend live provider credits.

The owner also reported passes for phone/desktop journeys, slow connections and error/API-limit behavior, hosting configuration and documented limitations. Those reports are distinct from automated coverage; axe checks do not establish full accessibility conformance or an actual screen-reader session.

[Verification details](tests/README.md) · [Baseline review and live-check evidence](https://github.com/richiepee0/city-weather-explorer/pull/23)

## Limits and privacy

- **Bounded discovery:** results can omit nearby cities or venues. Time limits, provider failures and shared quotas can produce partial results.
- **Practical guidance:** weather fit is an inference, not confirmation of opening hours, seating, admission, accessibility or venue facilities. Check the venue before setting off.
- **Weather summaries:** the seven-day outlook uses labelled summaries calculated from hourly data. Missing data stays unavailable or partial.
- **Shared application caps:** 100 Geoapify attempts and 1,000 Open-Meteo reserved attempts per UTC day, plus pacing and cooldowns. These are app policies, not an account-wide spending guarantee.
- **Visit-only app storage:** no account or continuous tracking. The app keeps location/search/weather data in browser memory and sends the selected location to the providers needed for each lookup. Only the unit preference may persist in the browser. Server budget storage retains counters and timing, not visitor locations.
- **Preview hosting:** live providers are enabled in the configured preview mode and disabled in the default/production mode. A future production release needs its own configuration and assurance work.

## Documentation

| Guide | Contents |
| --- | --- |
| [Demo summary](docs/demo-summary.md) | Short project pitch, walkthrough and presenter notes |
| [Development](docs/development.md) | Setup, validation commands, secrets, deployment and API details |
| [Weather](docs/weather.md) | Forecast contracts, local dates, refresh and units |
| [Nearby cities](docs/nearby.md) | Verification, radius, bounds and comparison cards |
| [Attractions](docs/attractions.md) / [Suggestions](docs/recommendations.md) | Places, deterministic ordering and weather explanations |
| [Consumer planning](docs/consumer-planning.md) | Venue identity, deduplication, zoos and compact outlook |
| [Device location](docs/device-location.md) / [Accessibility](docs/accessibility-review.md) | Permission recovery and mobile/keyboard coverage |
| [Scope decisions](docs/venue-photos-and-self-care.md) | Retained restaurants, removed photos and deferred self-care |

Jira holds planning attachments and story status; implementation-time validation notes remain in the feature guides. Production profiling, broader provider-quality checks and formal assistive-technology acceptance are separate follow-ups, not claimed passes in this wrap-up.

Data attribution is displayed in the application: [Geoapify](https://www.geoapify.com/), [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) and [Open-Meteo](https://open-meteo.com/).

