# City Weather Explorer

Find somewhere nearby that fits the weather: discover unique attractions and restaurants, understand each weather suggestion, and choose a place to visit. A US-focused React and Cloudflare Worker application with city, ZIP and one-time device-location search.

This test project uses text-only venue cards. Photos, image placeholders and photo-provider lookups were removed at the owner's request. Spas and nail salons remain paused; their controls are hidden and new category requests are rejected. The existing daily allowance remains 100 attempts.

SCRUM-19 retains on-demand restaurant browsing. Venue photos and self-care browsing are outside the current scope. See [current scope, request limits and acceptance criteria](docs/venue-photos-and-self-care.md).

Work is tracked in Jira. The initial foundation was delivered under **SCRUM-8**; **SCRUM-9** tracks preview hosting and request-budget validation. **SCRUM-10** adds the location API.

## Current scope

The React shell connects to a same-origin Cloudflare Worker at `/api/health`. The interface reports service availability and allows a manual retry. Unknown API routes return JSON errors rather than the SPA's HTML.

The application supports US city/ZIP search, location selection, an Open-Meteo weather view with current conditions, the next 24 hours and a seven-day outlook, nearby-city comparisons, named attraction browsing by category, and explained weather-based attraction suggestions. Provider access uses shared request budgets and runtime configuration. The default/production build keeps provider access disabled and needs no Geoapify key or Cloudflare account to run locally. SCRUM-14 attractions and SCRUM-15 forecast suggestions were deployed and owner-accepted. SCRUM-16 adds visitor-triggered, one-time device location and was merged, deployed and owner-accepted. SCRUM-17 was merged and deployed; the owner passed the phone test, with actual screen-reader acceptance still pending. SCRUM-18 improves consumer planning with venue deduplication, per-place weather explanations, zoos and a collapsed seven-day outlook. See [selected weather](docs/weather.md), [nearby-city comparisons](docs/nearby.md), [attractions](docs/attractions.md), [forecast suggestions](docs/recommendations.md), [device location](docs/device-location.md), [accessibility review](docs/accessibility-review.md) and [consumer planning](docs/consumer-planning.md) for contracts and validation gates.

## Prerequisites

- Node **24.24.0** (Node 24 LTS), pinned in `.node-version`.
- npm **11 or 12**. Dependencies and the lockfile are pinned; use `npm ci` for repeatable installs.

The installed Cloudflare tooling requires a newer runtime than Node 22.12. Switch to the pinned Node version before running commands; a system-wide upgrade is not required if you use a version manager or portable Node installation. Node is needed for build tools; production runs in the Workers runtime.

## Local development

```sh
git clone https://github.com/richiepee0/city-weather-explorer.git
cd city-weather-explorer
npm ci
npm run dev
```

Open <http://127.0.0.1:5173>. The Cloudflare Vite plugin serves the interface and runs the local Worker together. Stop it with Ctrl+C. The development port is fixed; stop an existing process on 5173 before starting a second server.

Verify the API at <http://127.0.0.1:5173/api/health>. Expected JSON:

```json
{ "status": "ok", "service": "city-weather-explorer" }
```

## Validation

```sh
npm run lint
npm run typecheck
npm test
npm run build
npm run test:runtime
```

`npm run check` runs lint, tests, and the production build (including all TypeScript checks). `npm run types:generate` regenerates `worker-configuration.d.ts` from `cloudflare.config.ts` using the project-local Cloudflare CLI (`cf`). Commit regenerated types when bindings change. `npm run preview` serves the production build locally after a build; it does not deploy it.

Browser checks exercise the real local Worker and controlled UI journeys across Chromium, Firefox and WebKit, including axe scans, keyboard navigation, reflow and error recovery:

```sh
npx playwright install chromium firefox webkit
npm run test:e2e
```

If Chrome is already installed, it can be used instead. Set `PLAYWRIGHT_CHANNEL=chrome` in the command environment (`$env:PLAYWRIGHT_CHANNEL = 'chrome'` in PowerShell), then run `npm run test:e2e -- --project=chromium`. This selects only the Chromium project; Firefox and WebKit still need their matching Playwright browsers.

Smoke tests disable Cloudflare's optional request-metadata lookup for deterministic local runs. The optional Worker inspector listener is disabled in `vite.config.ts`; enable it there if you need Worker debugging.

GitHub's `Project checks` workflow runs the checks and the three-engine browser suite with saved accessibility reports on pull requests and changes to main. It does not deploy or consume weather/location quotas.

## Preview preparation

`npm run validate:preview` checks a build for the separate `city-weather-explorer-preview` Worker without uploading it or needing a Cloudflare login. It does not deploy production. After that build, `npm run profile:startup` captures a local startup CPU profile under the ignored `.cloudflare` directory. Startup profiling does not measure per-request CPU or provider latency.

Foundation HTTPS/routing/header checks and bounded synthetic requests have passed on the hosted preview. Representative cold/missing-cache measurements and live provider accounting remain pending. Jira holds the request-budget assumptions and validation evidence needed before the hosting-validation ticket is Done.

Preview builds also expose fixed synthetic workloads at `/api/preview-probe/location`, `/nearby`, `/attractions`, and `/weather` (the latter three use the same `/api/preview-probe` prefix). They exercise runtime validation, standard signing/verification, parsing, and bounded normalization without provider calls or user-supplied data. They return summaries only and make no per-request CPU claims; use platform metrics for that measurement. These routes are absent from the production entry point and are not production provider/security adapters.

## Project boundaries

| Location | Responsibility |
| --- | --- |
| `src/app` | App shell, providers, query-client defaults |
| `src/components` | Accessible reusable interface pieces |
| `src/features/health` | Same-origin health request and response validation |
| `src/styles` | Design tokens and global styles |
| `shared/contracts` | Browser-safe runtime schemas and DTO types |
| `worker` | Server-only routing and Cloudflare entry point |
| `worker/routes`, `worker/providers`, `worker/security` | Location orchestration, bounded Geoapify access, signed selection references |
| `tests` | API contracts, mocked UI scenarios, and real local browser smoke tests |
| `docs/planning` | Planning status and reference notes |

Oxlint enforces hooks rules and rejects server/secret imports from frontend/shared source. TypeScript checks frontend, Worker, configuration, and test code separately. Vitest is intentionally configured separately from the Cloudflare Vite plugin: contract tests exercise the pure HTTP handler; Playwright verifies it in the actual local Worker runtime.

## Secrets and data

The default disabled foundation requires no secrets. Location lookups require `GEOAPIFY_API_KEY` and `LOCATION_SIGNING_SECRET` as Worker secrets (local ignored `.dev.vars` for development). Generate an independent signing secret with at least 32 random bytes; the Geoapify key is not the signing secret. `.dev.vars.example` contains placeholders only. These optional runtime secrets are described by `LocationEnv`; the config does not declare required secrets that would block a disabled foundation build. Do not copy real keys into `VITE_*` variables, frontend/shared files, GitHub, Jira, or public documents. `.env*`, `.dev.vars*`, local credentials, generated output, and dependency folders are ignored; only explicitly named placeholder examples are allowed.

Health and location responses are not cached. The API does not log request bodies, keys, descriptors, IP addresses, device coordinates, or full provider URLs. No location data is persisted. SCRUM-16 requests browser location only after an explicit Use my location action, with provider disclosure, cancellation and manual-search fallback. No account or continuous location tracking is added. Signing protects reference integrity; it does not encrypt coordinates, authenticate visitors, or prevent quota abuse. Keep descriptors and search results in browser memory when wiring the UI. Worker observability remains disabled; review platform URL/request logging before using real device coordinates. Static assets and API responses apply basic content-type/security headers; the complete production header and privacy review remains in later release work.

## Location API (SCRUM-10)

Both routes require JSON POST bodies and return `Cache-Control: no-store`. The API rejects query strings, cross-origin browser requests, invalid schemas, and bodies exceeding 8 KiB. A two-second body-read deadline prevents stalled uploads. Calls have a request ID; all upstream exceptions are sanitized.

| Route | Body | Result |
| --- | --- | --- |
| `/api/locations/search` | `{ "type": "city", "query": "Newark, NJ" }` or `{ "type": "zip", "query": "07102" }` | Up to five options with city/state labels and signed `reference` strings; an unmatched ZIP yields an empty list |
| `/api/locations/resolve` | `{ "source": "option", "optionRef": "..." }` | Verified selection, signed `descriptor`, expiry and metadata, with no extra geocoding request |
| `/api/locations/resolve` | `{ "source": "device", "coordinates": { "lat": 40.74, "lon": -74.17 } }` | City-level reverse lookup label with the submitted coordinates retained as the origin |
| `/api/locations/resolve` | `{ "source": "renewal", "descriptor": "..." }` | One reverse lookup for an existing signed origin; no new GPS read required |

Requests cover the 50 states and DC. Results reject territories, unsupported countries, neighborhood-only records, and fuzzy ZIP substitutions. ZIPs remain strings. Invalid required data is skipped with `meta.partial`, or produces a typed provider-data failure when no usable record remains. Source attribution and provider retrieval time accompany results; resolving a signed option preserves the original retrieval time.

Options last 24 hours. Origin descriptors last two hours. A validly signed origin can be re-resolved within 24 hours of issue; older references require a new search/location action. The client must attempt renewal only once per failed/expired request flow, then show retry/search. This stateless API does not track single-use references or prevent replay. Future dependent routes must verify `purpose: origin` and ordinary expiry, never use the renewal exception. City/ZIP representative points and device coordinates are distinct origin types. Reverse-lookup time zones come from the returned city record; border/time-zone coverage remains a live-data validation item.

Provider access uses only fixed HTTPS Geoapify geocoding paths, `redirect: manual` with every 3xx rejected, a five-second fetch/body budget, a 512 KiB streamed response cap, and at most five records. The pinned runtime requires a compatibility flag for `redirect: error`; manual rejection avoids that dependency. There are no automatic retries; `429` responses include bounded `Retry-After` guidance. No caller-controlled provider URL, public proxy, persistent location cache, or raw upstream error is exposed.

`UPSTREAM_LOOKUPS_ENABLED` is `true` for `--mode preview` and `false` for the default/production build. This source setting preserves the validated preview behavior across redeployments. Missing secrets, per-client limiter, shared budget, or budget storage fails closed. Under SCRUM-13, `LOCATION_RATE_LIMITER` allows approximately thirty incoming requests per minute for a minute-scoped HMAC identifier derived transiently from the trusted edge IP header. Search/selection, weather and automatic attractions use four incoming requests; opening Nearby cities adds up to six. The former ten-request allowance could block repeated comparison journeys. The independent outbound daily caps, pacing and cooldowns are unchanged. Shared-network visitors can share this incoming limit. Namespace IDs remain `31010010` (preview) and `31010011` (default).

### Shared geocoding budget

All application geocoding runs inside a SQLite-backed `GeoapifyBudget` Durable Object, after a transactional reservation. Both builds deliberately bind `GEOAPIFY_BUDGET` to the **deployed `city-weather-explorer-preview` Worker** and use the fixed object name `geoapify-geocoding-v1`. This named cross-Worker binding shares the same allowance; using separate `ctx.exports` namespaces would split it. See [Cloudflare binding configuration](https://developers.cloudflare.com/cf/projects/cloudflare-config/) and [transactional Durable Object storage](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/).

| Control | Application policy |
| --- | --- |
| Daily cap | 100 outbound Geoapify geocoding/discovery attempts per UTC calendar day, shared across callers |
| Pacing | At least one second between starts; at most one request in flight |
| Charging | Reserve before calling Geoapify; errors/timeouts still count; no automatic retries |
| Provider 429 | Persist the provider's bounded `Retry-After` as a shared cooldown |
| Persistence | Day, count, next allowed timestamp only; no IPs, searches, coordinates, or keys |
| Rejected work | Invalid input, signed-option selection, and denied reservations use no provider allowance |

These conservative constants are application policy, **not verified Geoapify plan limits or an account-wide credit/spending guarantee**. Other applications, API keys, dashboards, or endpoints bypassing this object are not counted. The owner confirmed this free project is dedicated to the app. SCRUM-13 extends the same unchanged 100-attempt allowance to twenty-result Places pages and canonical-city reverse lookups; see [discovery accounting](docs/nearby.md). Provider-account reconciliation remains a release check.

The shared namespace was provisioned by deploying PR #7 to the preview Worker with traffic disabled, before retrying the dependent default Worker deployment. For a fresh account, bootstrap the host with its flag disabled first, then enable it after validation. The budget uses the preview Worker's runtime API key and feature flag; enabling another caller alone cannot enable this host. Keep the object name, host Worker, export name and storage intact across deployments to retain counters. The unused default Worker's class export does not create a separate allowance for requests, because both bindings explicitly target the preview host. Moving the coordinator to a dedicated production host needs a planned migration before a production release. Branch previews also intentionally share this budget; synthetic tests override the binding and never use the deployed object.

Unit/contract tests use synthetic provider responses and test-only keys; CI spends no provider credits. They cover concurrent requests, durable pacing/daily limits, UTC rollover, failure accounting, and closed behavior when accounting is unavailable. `npm run test:runtime` runs built Workers in workerd with real cross-Worker Durable Object RPC and SQLite, intercepting all outbound provider traffic. It verifies shared pacing across visitors and that a provider cooldown survives a full runtime restart. It also covers parsing and standard signing/verification, not live latency or native limiter accuracy. Verify the native limiter binding on the deployed preview before enabling lookups.

### Live preview validation — December 21, 2026

The owner confirmed that Geoapify uses the Free plan and is dedicated to this app. Preview runtime secrets, the shared Durable Object, the native rate-limiter binding, and disabled Worker logs/traces were checked before enabling preview lookups. In the hosted browser, `Newark` returned five distinguishable city/state choices; selecting Newark, NJ succeeded. `07102` returned Newark, NJ 07102 and its selection also succeeded. Those journeys used two outbound geocoding attempts; signed selections make no extra provider requests. One additional reverse lookup using fixed Newark sample coordinates returned Newark and retained the supplied point. A four-digit ZIP returned 400 without provider access, and the default/production endpoint still returned the expected disabled 503. All checked responses used `Cache-Control: no-store`. Provider-dashboard usage reconciliation, broader coverage/time-zone checks, and representative latency/CPU profiling remain pending. Do not mark all SCRUM-9 release gates complete based on these smoke tests.

## Planning and follow-up

### Selected weather (SCRUM-12)

`POST /api/weather` verifies an origin descriptor and returns canonical current/full-scope weather with no-store responses. The weather view converts °F/°C and wind units locally, keeps unit preference only, calculates labelled local-calendar daily summaries, pauses refresh while hidden and retains labelled prior data after a failed refresh. A separate weather-only instance of the existing Durable Object caps reserved Open-Meteo attempts at 1,000/day. `WEATHER_LOOKUPS_ENABLED` is true in preview mode and false by default. See [weather contract, budget, tests and acceptance criteria](docs/weather.md). This work is tracked in [SCRUM-12](https://richiepee0.atlassian.net/jira/browse/SCRUM-12), covering planning references B06/B07. Deployed weather acceptance is a separate step from local/CI verification.

The Word planning documents and wireframes remain review references in Jira. Planning attachments are excluded from Git; Jira records their acceptance and work status. `docs/planning/README.md` describes the remaining validation gates.

### Nearby comparisons (SCRUM-13)

`POST /api/nearby-cities` verifies the selected origin, normalizes bounded Places candidates to city-level identities, excludes the selected city/duplicates and returns up to five distance-sorted selections within 30 miles. Weather and Things to do start automatically; Nearby cities starts only when opened and waits for any active place query to settle. Independent current-only weather cards share the unit preference and support city switching. Incomplete discovery is labelled separately from an empty result and preserves previously verified same-origin cities when available. [SCRUM-13](https://richiepee0.atlassian.net/jira/browse/SCRUM-13), [the implementation notes](docs/nearby.md) and [lightweight loading](docs/lightweight-discovery.md) record limits and pending live acceptance.

### Named attractions (SCRUM-14)

`POST /api/attractions` verifies an origin and requests up to twenty named museums, parks and landmarks per category inside fifteen miles. A deduplicated list supports local category filtering, local pagination, shared distance units and destination-only external links. Nearby/attraction provider steps share a bounded FIFO and the unchanged Geoapify daily allowance. [SCRUM-14](https://richiepee0.atlassian.net/jira/browse/SCRUM-14) and [the contract/acceptance notes](docs/attractions.md) record operating limits and pending live acceptance.

Merge changes through reviewed pull requests after checks pass. CPU/quota profiling remains in progress under SCRUM-9. Location/search (SCRUM-10/SCRUM-11), selected weather (SCRUM-12, PR #9) and nearby comparisons (SCRUM-13, PR #10) are merged. On December 21, 2026 the owner accepted the weather preview, and a live Newark check displayed Harrison, East Newark, Kearny, East Orange and Irvington with distances/current weather. The broader nearby/provider profiling and release gates remain separate. SCRUM-14 named attractions and SCRUM-15 forecast suggestions are merged, deployed and owner-accepted. SCRUM-16 device-location UI is merged, deployed and owner-accepted. SCRUM-17 adds accessibility/mobile fixes and a three-engine review; its deployed manual acceptance and the production release remain pending. No paid-plan change is included.

