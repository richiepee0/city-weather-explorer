# Dining and deferred features — SCRUM-19

[Jira story](https://richiepee0.atlassian.net/jira/browse/SCRUM-19)

## Current scope

The owner removed venue photos from this test project after the deployed image work remained unresolved. Activity cards are text-only: venue name, category, weather explanation, approximate distance, address, map/directions and available website links. No photo, decorative category illustration, missing-image message, photo retry control or Wikimedia attribution appears.

Restaurants remain available on demand. Spas and manicure/pedicure browsing remain paused. Their controls are absent and new category requests are rejected before provider work. Legacy category data stays readable for compatibility; no treatment or service availability is invented.

## Request behaviour

Selecting a location loads museums, parks, landmarks and zoos using the existing bounded category requests. Selecting Restaurants makes one category request. Reusing loaded data, local filters, sorting, units or six-card pagination makes no additional discovery request.

The `/api/attractions/photo` endpoint is retired and returns the standard no-store JSON 404 without validating an origin or calling a provider. The photo RPC method, Place Details adapter, Wikimedia/Wikipedia/Wikidata retrieval, image caches, article matching, browser photo queue and rendering components have been removed. Geoapify's source-supplied Wikidata ID is retained only as an identity hint for duplicate reconciliation; no external entity lookup occurs.

The shared Geoapify cap remains **100 attempts per UTC day**, with the existing pacing, cooldowns, validation and privacy controls. There are no photo-related detail or media requests and no replacement paid image provider or new key.

## Acceptance criteria

1. Render readable text-only cards across mobile and desktop, retaining deduplication, deterministic sorting, forecast reasons, category filters, pagination and destination links.
2. Show no venue image, illustration, photo loading/error/retry UI or image credits; make no photo endpoint, Place Details or Wikimedia-family request while browsing or expanding results.
3. Preserve on-demand Restaurants and reuse its loaded list. Keep Spas and Manicure & pedicure paused.
4. Return JSON 404/no-store for the retired photo route without provider work. Keep standard discovery origin verification and request budgets intact.
5. Keep the seven-day outlook collapsed initially and independently operable by touch and keyboard.
6. Pass lint/types/build, discovery/runtime/RPC, preview dry run and three-engine browser/accessibility checks; verify the deployed text-only experience separately.

## Historical work

Deployed smoke check on December 29, 2026: selecting Newark, NJ loaded weather and 65 attractions. The first six named museum cards retained forecast-based reasons, distances, addresses and map/directions links. The attraction region contained zero images or figures and no photo/illustration messages or credits. The seven-day outlook was collapsed. Selecting Restaurants loaded 20 named results with reasons and destination links. Spas and manicure/pedicure controls were absent. This records one desktop live journey; mobile layout, no-photo-request and three-engine accessibility coverage remain automated checks rather than a new manual phone test.

PRs #16 and #18–#20 contain the attempted venue-photo implementation and its validation findings. Their work remains in Git history. Actual-photo coverage is no longer an acceptance gate for this test project's current scope; the earlier unresolved image issue is retired rather than claimed to be fixed.
