# Verification layers

- `worker/`: HTTP handler contracts, including health schema, method handling, cache headers, API JSON errors, and the asset-routing boundary.
- `ui/`: rendering, availability, malformed responses, and manual recovery through mocked HTTP. No live external providers are contacted.
- `e2e/`: Playwright against the local Cloudflare Vite/Worker runtime, covering the API and interface together.
- `runtime/`: built Workers in workerd with cross-Worker Durable Object RPC and real SQLite persistence. Provider HTTP is intercepted with synthetic responses. Includes pacing across visitors and shared cooldown persistence after restarting workerd.

`worker/geoapify-budget.test.ts` uses a controlled clock and transactional storage fixture to verify the daily cap, UTC rollover, concurrency, failure accounting, and fail-closed behavior. `npm run test:runtime` requires `npm run build` first. Neither test layer spends real Geoapify credits.

Weather contracts cover validated origins/scopes, bounded provider parsing, partial sections, failure accounting and renewal. Calendar fixtures cover Eastern/Pacific dates and 23/25-hour DST days. Interface tests cover unit conversion/storage failure, late-response cancellation, stale retention, visible-only refreshes and Retry-After. The built runtime also exercises weather RPC, independent weather accounting and cooldown persistence; the narrow-screen browser journey uses intercepted location/weather responses, never live provider quotas.

Run `npm test` for contracts/UI and `npm run test:e2e` for browser smoke tests. CI uses Node from `.node-version`. Add behavior-based fixtures and journeys alongside future features; do not add empty tests to satisfy tooling.

Attraction tests cover named-result validation, optional fields/links, multi-category deduplication, radius/geography, partial/total failures, one-time renewal, local filters/pagination, cancellation, shared units/storage failure and request cooldowns. Queue tests bound concurrent nearby/attraction steps and ensure expired work never dispatches. A real workerd/SQLite journey runs the two sections concurrently and persists an attraction cooldown across restart. The Chromium journey checks keyboard filters, 320px layout, links without a personal origin, refresh recovery and city switching. Live provider quality and deployed acceptance remain separate checks.

Nearby fixtures cover canonical point/boundary identities, neighborhood-parent exclusion, distance/radius, same-name cities, partial results and discovery limits. Real built-runtime tests also cover Places HTTP parsing through the existing shared Geoapify allowance and a Places cooldown surviving restart. The comparison browser journey checks current-only card queries, independent failure, shared units, keyboard city switching and narrow-screen overflow. No CI test uses real providers.


SCRUM-15 recommendation fixtures cover inclusive precipitation/feels-like boundaries, explicit WMO codes, missing/duplicate/gapped samples, stale/failed/current-only weather, conservative source-category classification and non-mutating ordering. Local-time tests cover Eastern/Pacific midnight and spring/fall DST, including repeated hours. UI fixtures cover all categories, nearest-first override, unit changes, one selected-weather query under StrictMode, weather refresh changes and advice expiry/hidden return. Built workerd tests check the opt-in hourly extension through HTTP/RPC alongside the legacy shape with no extra provider attempts. The Chromium journey checks explained ranking, local controls, refresh fallback, privacy and 320px overflow. These are controlled checks; deployed live acceptance is recorded separately.
