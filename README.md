# City Weather Explorer

A US-focused React portfolio project for local weather, nearby-city comparisons, and attraction discovery through city, ZIP code, or device-location search.

Work is tracked in Jira. The initial foundation was delivered under **SCRUM-8**; **SCRUM-9** tracks preview hosting and request-budget validation. **SCRUM-10** adds the location API.

## Current scope

The React shell connects to a same-origin Cloudflare Worker at `/api/health`. The interface reports service availability and allows a manual retry. Unknown API routes return JSON errors rather than the SPA's HTML.

The location API supports city/ZIP search and option/device resolution behind a disabled-by-default provider switch. The visible interface is still the foundation: search controls, browser geolocation, weather data, nearby-city comparisons, and attractions belong to later tickets. The default build makes no live provider calls and needs no Geoapify key or Cloudflare account to run locally.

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

Browser smoke tests verify the real local Worker, API error routing, a 320px layout, and keyboard skip navigation:

```sh
npx playwright install chromium
npm run test:e2e
```

If Chrome is already installed, it can be used instead. Set `PLAYWRIGHT_CHANNEL=chrome` in the command environment (`$env:PLAYWRIGHT_CHANNEL = 'chrome'` in PowerShell), then run `npm run test:e2e`.

Smoke tests disable Cloudflare's optional request-metadata lookup for deterministic local runs. The optional Worker inspector listener is disabled in `vite.config.ts`; enable it there if you need Worker debugging.

GitHub's `Project checks` workflow runs the checks and Chromium smoke tests on pull requests and changes to main. It does not deploy or consume weather/location quotas.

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

Health and location responses are not cached. The API does not log request bodies, keys, descriptors, IP addresses, device coordinates, or full provider URLs. No location data is persisted, and no browser geolocation prompt, account, or polling is added here. Signing protects reference integrity; it does not encrypt coordinates, authenticate visitors, or prevent quota abuse. Keep descriptors and search results in browser memory when wiring the UI. Worker observability remains disabled; review platform URL/request logging before using real device coordinates. Static assets and API responses apply basic content-type/security headers; the complete production header and privacy review remains in later release work.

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

`UPSTREAM_LOOKUPS_ENABLED` is `false` in both builds. Missing secrets, per-client limiter, shared budget, or budget storage fails closed. `LOCATION_RATE_LIMITER` retains the approximate ten incoming requests per minute allowance for a minute-scoped HMAC identifier derived transiently from the trusted edge IP header. Shared-network visitors can share it. Namespace IDs remain `31010010` (preview) and `31010011` (default).

### Shared geocoding budget

All application geocoding runs inside a SQLite-backed `GeoapifyBudget` Durable Object, after a transactional reservation. Both builds deliberately bind `GEOAPIFY_BUDGET` to the **deployed `city-weather-explorer-preview` Worker** and use the fixed object name `geoapify-geocoding-v1`. This named cross-Worker binding shares the same allowance; using separate `ctx.exports` namespaces would split it. See [Cloudflare binding configuration](https://developers.cloudflare.com/cf/projects/cloudflare-config/) and [transactional Durable Object storage](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/).

| Control | Application policy |
| --- | --- |
| Daily cap | 100 outbound geocoding attempts per UTC calendar day, shared across callers |
| Pacing | At least one second between starts; at most one request in flight |
| Charging | Reserve before calling Geoapify; errors/timeouts still count; no automatic retries |
| Provider 429 | Persist the provider's bounded `Retry-After` as a shared cooldown |
| Persistence | Day, count, next allowed timestamp only; no IPs, searches, coordinates, or keys |
| Rejected work | Invalid input, signed-option selection, and denied reservations use no provider allowance |

These conservative constants are application policy, **not verified Geoapify plan limits or an account-wide credit/spending guarantee**. Other applications, API keys, dashboards, or future Geoapify endpoints bypassing this object are not counted. Confirm the project's actual plan, other usage, and endpoint credit costs before enabling traffic or changing the limits. Only geocoding search/reverse are coordinated here.

Deploy the preview Worker first with traffic still disabled, so its Durable Object namespace exists before any default/production Worker refers to it. The budget uses the preview Worker's runtime API key and feature flag; enabling another caller alone cannot enable this host. Keep the object name, host Worker, export name and storage intact across deployments to retain counters. The unused default Worker's class export does not create a separate allowance for requests, because both bindings explicitly target the preview host. Moving the coordinator to a dedicated production host needs a planned migration before a production release. Branch previews also intentionally share this budget; synthetic tests override the binding and never use the deployed object.

Unit/contract tests use synthetic provider responses and test-only keys; CI spends no provider credits. They cover concurrent requests, durable pacing/daily limits, UTC rollover, failure accounting, and closed behavior when accounting is unavailable. `npm run test:runtime` runs built Workers in workerd with real cross-Worker Durable Object RPC and SQLite, intercepting all outbound provider traffic. It verifies shared pacing across visitors and that a provider cooldown survives a full runtime restart. It also covers parsing and standard signing/verification, not live latency or native limiter accuracy. Verify the native limiter binding on the deployed preview before enabling lookups.

Before enabling the feature, verify runtime secrets and bindings, confirm the provider allowance and other project usage, and review deployed logging settings. Then enable preview only for a bounded live check of Newark, `07102`, selection, reverse coverage, timing, and provider usage reconciliation. The SCRUM-11 search interface is merged; live-provider acceptance remains pending. This budget change does not enable or deploy live traffic.

## Planning and follow-up

The Word planning documents and wireframes remain review references in Jira. Planning attachments are excluded from Git; Jira records their acceptance and work status. `docs/planning/README.md` describes the remaining validation gates.

Merge changes through reviewed pull requests after checks pass. Preview hosting and CPU/quota profiling are in progress under SCRUM-9. The location API (SCRUM-10) and city/ZIP search interface (SCRUM-11) are merged; live validation, weather, canonical city normalization, and production release remain pending. This shared-budget change includes no paid-plan change or provider-enabled deployment.

