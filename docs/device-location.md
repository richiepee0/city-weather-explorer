# Use my location — SCRUM-16

Tracked in [SCRUM-16](https://richiepee0.atlassian.net/jira/browse/SCRUM-16). This connects the visitor-facing browser action to the device-resolution endpoint delivered under SCRUM-10. City/ZIP search, selected weather, nearby comparisons, attractions and forecast suggestions remain the same downstream features.

## Description for Jira

As a visitor, I want to use my device's current location to see local weather, nearby cities and attractions without typing a city or ZIP code.

## Visitor behavior

**Use my location** appears beside the search controls. Its description explains that Geoapify receives the location for place searches and Open-Meteo receives it for weather, while this app keeps location data only in memory for the current visit. No permission request, permission-state query, provider call or location watch is initiated by mounting or reloading the app. An existing browser permission may allow the action immediately; a new prompt is controlled by the browser.

A click requests one current position. The UI announces acquisition and place resolution separately, prevents duplicate clicks and offers **Cancel location request**. Typing/submitting a manual search, choosing another location or unmounting cancels the application attempt. A generation check and abort signals ignore late browser/HTTP callbacks, including responses from an earlier attempt. Cancel cannot dismiss a native permission prompt or retract a provider request that has already started; its message explains that any remaining browser prompt can be dismissed. No `watchPosition` or movement tracking is used.

A supported result becomes the selected **device** origin, retaining the submitted point rather than replacing it with a city centroid. The city label, IANA time zone, descriptor and attribution come from the existing validated Worker response. The weather heading receives keyboard focus after success. The existing dashboard loads selected weather, nearby cities and their comparisons, attractions and forecast suggestions. A visible note identifies a device location as potentially approximate. Accuracy is not guaranteed by a browser position or city label.

Previously selected data stays clearly associated with the previous city while acquiring/resolving the new point. A denied or failed attempt preserves that selection and leaves manual search available. Successful selection changes reuse existing cancellation and device-query cleanup. Refreshing weather or renewing an expired signed origin uses the existing point; it does not read GPS again. An explicit new click is needed to obtain a new device position.

## Bounds and recovery

| Situation | Behavior |
| --- | --- |
| Permission denied, OS/browser policy block | Explain the block, suggest browser settings if desired, retain manual search |
| Unsupported browser or insecure context | No native location request; explain and offer manual search |
| Position unavailable or acquisition timeout | Recoverable message; no automatic retry or reverse lookup |
| Invalid coordinates/accuracy or a position timestamp over 60 seconds from the client clock | Reject before sending a point to the Worker |
| Outside the 50 US states/DC | Display supported coverage from the typed 422 response; keep search available |
| Provider/configuration/network failure or unusable response | Sanitized message; retain previous selection and manual recovery |
| 429 response | Honor bounded Retry-After, disable the device action until expiry, never retry automatically |

The one-shot request uses `enableHighAccuracy: false`, `maximumAge: 0` and a ten-second acquisition timeout. High accuracy is a hint rather than a guarantee. Because the browser acquisition timeout excludes permission-prompt waiting, an additional thirty-second application deadline bounds the whole attempt and ignores late results. A client-clock check also rejects success after that deadline if timers were suspended. Device resolution has a fifteen-second frontend fetch/body deadline, with cancellation propagation and listener/timer cleanup. These client limits do not alter the existing backend provider bounds.

## API, accounting and privacy

The frontend posts only `{ "source": "device", "coordinates": { "lat": ..., "lon": ... } }` to `/api/locations/resolve`, validates its response and verifies that the returned kind and point match. It does not send altitude, speed, heading, accuracy or native error text. No coordinates or descriptors are placed in app URLs, rendered as raw numbers, logged or persisted. Only the existing unit preference may be stored. Browser/OS permission and location-cache retention are outside the app's control.

The existing Worker performs one budgeted reverse lookup and issues an ordinary signed origin. All downstream APIs still verify that origin and use existing budgets, pacing, cancellation, renewal and cooldowns. No additional search-before-resolve, automatic location polling, new provider adapter, key, binding, feature flag, allowance increase or paid plan is introduced. Geoapify remains capped at 100 shared attempts per UTC day; weather remains capped at 1,000 reserved attempts. Synthetic tests intercept providers and use fixed sample coordinates.

The existing `Permissions-Policy: geolocation=(self), camera=(), microphone=()` is retained. HTTPS/localhost and browser permission are required; an embedding frame or browser/OS policy can still deny access. The app handles that outcome rather than weakening those policies. Live-device acceptance must include a supported desktop/mobile browser, denied permission and manual-search recovery. Worker observability stays disabled; broader production logging/header/privacy review and provider usage reconciliation remain release gates.

Official references: [W3C Geolocation API, consent, one-shot requests and timeout semantics](https://www.w3.org/TR/geolocation/) and [Playwright emulated geolocation/permissions](https://playwright.dev/docs/api/class-browsercontext#browser-context-set-geolocation).

## Acceptance criteria

1. Display a keyboard-accessible **Use my location** action with a short explanation of location use and provider destinations.
2. Request one browser position only after an explicit click; never prompt on mount/reload, query permission automatically, continuously watch movement or retry without another visitor action.
3. Resolve a supported device point through the existing endpoint and populate weather, nearby cities, attractions and forecast suggestions using that point. Label its potentially approximate nature and focus the selected-weather heading.
4. Distinguish denied/blocked permission, unsupported browser/insecure context, unavailable/stale/invalid position, timeout, unsupported US coverage and service failure. Preserve existing selected data on failure and keep manual search usable.
5. Support cancellation, prevent duplicate attempts, abort obsolete frontend HTTP work and ignore late native/HTTP results so they cannot override manual selection, a newer request or an unmounted app.
6. Keep location-bearing data in memory, out of app URLs/logs/persistent storage; persist only unit preference. Reuse existing refresh/renewal and rate-limit/budget controls without new GPS reads or quota increases.
7. Pass contract/interface checks and Chromium journeys for emulated success, denied permission, unsupported geography, keyboard access, narrow layout, persistence and no automatic reload lookup. Record real-device preview acceptance separately after review/merge/deployment.

## Validation status

SCRUM-16 was merged in PR #13 and deployed. The owner confirmed Use my location worked after browser/device permission and timeout troubleshooting; acceptance is recorded on the PR. No timeout/configuration change was made to obtain that result. CI browser tests emulate fixed sample positions and permission decisions and do not access the owner's real location. Broader mobile/OS and assistive-technology checks remain in SCRUM-17. Production release and the separate Liberty State Park source-record follow-up remain outside SCRUM-16.
