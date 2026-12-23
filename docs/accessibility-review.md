# Mobile, accessibility and journey review — SCRUM-17

Tracked in [SCRUM-17](https://richiepee0.atlassian.net/jira/browse/SCRUM-17). The owner accepted the deployed SCRUM-16 device-location flow after resolving the browser/device permission and timeout issues. This review adds interface fixes and repeatable checks to the existing feature set; it does not change provider APIs, location acquisition limits, quotas or deployment flags.

## Description for Jira

As a visitor, I want the application to work comfortably on phones, tablets and desktops, including with a keyboard and assistive technology, so I can find weather and places and recover from errors.

## Findings and changes

| Finding from source/interface review | Change | Verification |
| --- | --- | --- |
| Search validation was not programmatically associated with the input | Connect help/error IDs and `aria-invalid`; use the shared request schema and clear invalid state when edited | Invalid ZIP and punctuation-only city cases, no provider call for invalid input, accessible descriptions and focus |
| Async search/selection could leave keyboard focus on the document, and nearby switching used animation-frame timing | Focus result heading/count after results commit, then the selected weather heading after its view commits; focus manual search for empty/error/cancel outcomes | Keyboard search-to-weather sequence, city switching, malformed responses and no-animation-frame regression |
| A late search could reveal old choices after the visitor edited the input | Abort and invalidate the old search on edit, clear choices, retain the current input focus | Delayed-response cancellation fixture |
| The horizontal hourly strip lacked explicit keyboard access/instructions | Add a focusable, named forecast group with instructions; give its outer scroller ownership of overflow | Tab order, left/right scrolling and visible focus in browser tests |
| The units container clipped outlines with `overflow: hidden` | Keep overflow visible and round individual buttons | Computed focus-ring and overflow checks during keyboard navigation |
| Light decorative borders were also used to identify controls | Add a separate control-border token `#758279`; keep decorative panel borders separate and set explicit readable placeholder color | Control border about 3.98:1 against `#fffefb` (about 4.01:1 against white); browser contrast check requires at least 3:1 |
| Nearby refresh buttons repeated the same accessible name | Include the city/state in each card's refresh name while retaining visible wording | Distinct named controls for Harrison and Kearny |
| Attraction map links omitted the visible words “View map” from their accessible name | Include “View map” followed by the place name | Unmodified axe label-in-name checks across all three engines |
| Compact buttons/links and rigid layout edges reduced narrow-screen usability | Prefer 44px button targets and card links; allow header wrapping, flexible weather columns, bounded padding and text wrapping; remove a forced body-width floor | 320/768/1280px journeys, minimum button dimensions, 200% text and text-spacing checks |

Normal body, muted and accent text tokens were checked against the existing surface: approximately 11.66:1, 5.82:1 and 6.46:1 respectively. These token calculations are narrower than a complete contrast audit; rendered states are also scanned. Disabled controls and decorative lines have different requirements. The chosen 44px button preference is a usability target, not a claim that WCAG AA universally requires 44px.

The hourly strip remains intentionally scrollable inside the page. Individual cards fit the narrow viewport and its group can be focused and scrolled with arrow keys. Whole-page horizontal overflow is checked separately; the body no longer forces a minimum width that can exceed a narrow viewport's available content area.

## Repeatable test coverage

`tests/e2e/accessibility.spec.ts` scans home, populated dashboards, ZIP selection, search results, validation errors, failed refreshes and device pending/timeout states. It uses pinned `@axe-core/playwright` with WCAG 2.0/2.1/2.2 A/AA tags and best-practice rules. No nodes or rules are excluded and no known violations are suppressed. A successful scan means no automatically detected violations in that sampled state; it does not prove complete WCAG conformance.

The browser suite now runs in Playwright Chromium, Firefox and WebKit. Existing search, geolocation, weather, nearby, attraction and suggestion journeys run in each engine alongside the new checks. They use synthetic, intercepted provider responses, including emulated location permissions/positions; Chromium uses the native Playwright geolocation override, while Firefox/WebKit use a deterministic current-position callback because their override produces positions rejected by current-position validation; no owner's real coordinates or live provider credits are used. Query/request counts check that filters and unit changes remain local.

The new journeys cover:

- Home and complete dashboard accessibility scans and a saved accessibility-tree representation.
- City selection, filters, all loaded attractions, local pagination/order/units and page reflow at 320, 768 and 1280 CSS pixels, with screenshots. Enlarged-text weather columns must also retain readable widths, rather than only avoid overflow.
- Keyboard skip navigation, input/results/selected-weather focus, unit focus outlines, hourly scrolling, unique nearby refresh names and city switching.
- 200% text with increased line/paragraph/word/letter spacing, plus reduced-motion behavior. Enlarged home/dashboard states are also scanned; viewport captures show each section without exceeding WebKit’s full-page image-size limit. These are controlled layout checks, not a claim of testing every browser zoom/display combination.
- ZIP leading zeros and representative-origin distance labels.
- Input-associated validation and announced result counts.
- Failed weather/places refreshes retaining labelled data, paused recommendations and successful recovery.
- Device timeout and pending/cancel states retaining a usable keyboard path back to manual search.
- Rendered input-boundary/focus contrast and preferred button target sizes.

GitHub CI preserves `playwright-report/` and `test-results/` as **browser-accessibility-results** for fourteen days. The HTML report links axe JSON, screenshots, accessibility-tree attachments and failure traces where produced. All attachments originate from controlled fixture data. CI actions and the new test dependency are pinned; the new upload action does not expand the workflow's existing `contents: read` permission.

## Acceptance criteria

1. Keep core controls/content usable at phone, tablet and desktop widths and with enlarged/spaced text, without page-level horizontal overflow or clipped essential controls.
2. Provide meaningful input labels/help/errors, result counts, loading/empty/error status messages, distinct card actions and visible keyboard focus.
3. Support keyboard city/ZIP selection, units, hourly scrolling, nearby switching and attraction controls; keep focus tied to the committed destination and prevent late results from stealing it.
4. Exercise the complete existing journeys and recovery states in Chromium, Firefox and WebKit using controlled provider/permission fixtures; fix blocking failures and record outcomes.
5. Preserve functional correctness, privacy and request-count/budget behavior; pass lint/types/contracts/runtime/build/preview checks and preserve reviewable browser/audit reports.
6. Complete the deployed owner/device and assistive-technology checklist below before closing the story. Record what was actually tested, not only that automated scans passed.

## Manual acceptance checklist after deployment

The owner reported that the deployed phone test passed on December 23, 2026. Device/browser/version were not supplied. Duplicate attraction records found during that test are addressed in SCRUM-18. This report does not establish an actual screen-reader session.

Automated semantic/keyboard checks and accessibility-tree output are not equivalent to listening to an actual screen reader. No physical iPhone/Android, NVDA, JAWS, VoiceOver or TalkBack session is claimed by CI. WebKit is an engine check, not a substitute for testing Safari on an Apple device.

| Check | How to verify | Status before merge/deployment |
| --- | --- | --- |
| Real mobile touch | On a phone, search/select, change units, scroll hours, choose a nearby city, filter/reveal attractions and switch ordering | Owner reported phone pass; device/browser not recorded |
| Real desktop keyboard | Tab from Skip to content through search/results, selected weather, forecast group and discovery controls; confirm focus is visible and not trapped | Deployed owner check pending |
| Screen reader | With NVDA/Firefox or Chrome, or VoiceOver/Safari, navigate headings/landmarks; hear field help/errors, result counts, units/selected state, named refresh controls and async updates without misleading repetition | Actual screen-reader check pending |
| Device permission and fallback | On a browser that permits location, test explicit success and deny/cancel/manual recovery; confirm managed-policy messages remain recoverable | Existing SCRUM-16 owner success recorded; changed focus/status behavior needs acceptance |
| Zoom/text and orientation | Enlarge browser text/zoom and rotate a phone; confirm readable content, retained controls and intended forecast scrolling | Real-device check pending |

Record browser/version, device/OS, assistive technology/version (when used), scenario and outcome in Jira. Source-provider quality, API-account reconciliation, per-request CPU/latency, production headers/logging and release promotion remain separate gates. The known Liberty State Park source-record follow-up remains separate.

## Validation status

Local contract/interface, lint/type and build checks run in the workspace. Browser binaries cannot be downloaded in this workspace, so browser/audit execution is delegated to the repository's GitHub CI runner. See the PR's latest CI run and preserved report for executed engine results. The first three-engine run exposed an attraction link label mismatch and cramped enlarged-text columns, which were fixed without excluding audit rules. Firefox/WebKit geolocation fixtures were made deterministic without changing application validation or deadlines. See the latest run for the final outcome. Review, merge/deployment and the manual checklist remain required before SCRUM-17 Done; no blanket accessibility certification is claimed.

Primary references: [WCAG 2.2](https://www.w3.org/TR/WCAG22/), [Reflow](https://www.w3.org/WAI/WCAG22/Understanding/reflow), [Target Size Minimum](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum), and [Playwright accessibility testing and its automation limits](https://playwright.dev/docs/accessibility-testing).
