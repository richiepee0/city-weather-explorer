# Verification layers

- `worker/`: HTTP handler contracts, including health schema, method handling, cache headers, API JSON errors, and the asset-routing boundary.
- `ui/`: rendering, availability, malformed responses, and manual recovery through mocked HTTP. No live external providers are contacted.
- `e2e/`: Playwright against the local Cloudflare Vite/Worker runtime, covering the API and interface together.
- `runtime/`: built Workers in workerd with cross-Worker Durable Object RPC and real SQLite persistence. Provider HTTP is intercepted with synthetic responses. Includes pacing across visitors and shared cooldown persistence after restarting workerd.

`worker/geoapify-budget.test.ts` uses a controlled clock and transactional storage fixture to verify the daily cap, UTC rollover, concurrency, failure accounting, and fail-closed behavior. `npm run test:runtime` requires `npm run build` first. Neither test layer spends real Geoapify credits.

Run `npm test` for contracts/UI and `npm run test:e2e` for browser smoke tests. CI uses Node from `.node-version`. Add behavior-based fixtures and journeys alongside future features; do not add empty tests to satisfy tooling.

