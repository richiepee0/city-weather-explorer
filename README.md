# City Weather Explorer

A US-focused React portfolio project for local weather, nearby-city comparisons, and attraction discovery through city, ZIP code, or device-location search.

Work is tracked in Jira. The initial foundation was delivered under **SCRUM-8**; **SCRUM-9** tracks preview hosting and request-budget validation.

## Current scope

The React shell connects to a same-origin Cloudflare Worker at `/api/health`. The interface reports service availability and allows a manual retry. Unknown API routes return JSON errors rather than the SPA's HTML.

City/ZIP search, geolocation, weather data, nearby-city comparisons, and attractions belong to later tickets. The foundation makes no live provider calls and needs no Geoapify key or Cloudflare account to run locally.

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

Hosted preview checks and representative workload measurements are still pending. Jira holds the request-budget assumptions and validation evidence needed before the hosting-validation ticket is Done.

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
| `tests` | API contracts, mocked UI scenarios, and real local browser smoke tests |
| `docs/planning` | Planning status and reference notes |

Oxlint enforces hooks rules and rejects server/secret imports from frontend/shared source. TypeScript checks frontend, Worker, configuration, and test code separately. Vitest is intentionally configured separately from the Cloudflare Vite plugin: contract tests exercise the pure HTTP handler; Playwright verifies it in the actual local Worker runtime.

## Secrets and data

The foundation requires no secrets. `.dev.vars.example` contains placeholders for later provider work. Do not copy real keys into `VITE_*` variables, frontend/shared files, GitHub, Jira, or public documents. `.env*`, `.dev.vars*`, local credentials, generated output, and dependency folders are ignored; only explicitly named placeholder examples are allowed.

The API's health response is not cached. There is no geolocation prompt, location persistence, user account, provider integration, or background polling in this ticket. Worker observability is disabled until logging/redaction is implemented and reviewed. Static assets and API responses apply basic content-type/security headers; the complete production header and privacy review remains in the later release work.

## Planning and follow-up

The Word planning documents and wireframes remain review references in Jira. Planning attachments are excluded from Git; Jira records their acceptance and work status. `docs/planning/README.md` describes the remaining validation gates.

Merge changes through reviewed pull requests after checks pass. Preview hosting and CPU/quota profiling are in progress under SCRUM-9. Data-provider adapters, canonical city normalization, and production release remain subsequent tasks. No cloud deployment or paid-plan change has been performed by the local preview preparation.
