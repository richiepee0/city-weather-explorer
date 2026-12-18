# Verification layers

- `worker/`: HTTP handler contracts, including health schema, method handling, cache headers, API JSON errors, and the asset-routing boundary.
- `ui/`: rendering, availability, malformed responses, and manual recovery through mocked HTTP. No live external providers are contacted.
- `e2e/`: Playwright against the local Cloudflare Vite/Worker runtime, covering the API and interface together.

Run `npm test` for contracts/UI and `npm run test:e2e` for browser smoke tests. CI uses Node from `.node-version`. Add behavior-based fixtures and journeys alongside future features; do not add empty tests to satisfy tooling.
