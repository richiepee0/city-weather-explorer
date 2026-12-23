# Selected-location weather

This implements backlog references B06 (current conditions and forecasts) and the relevant B07 units/refresh behavior. The work is tracked in [SCRUM-12](https://richiepee0.atlassian.net/jira/browse/SCRUM-12); B06/B07 remain planning references.

## Behavior and contract

`POST /api/weather` accepts `{ "descriptor": "<signed origin>", "scope": "full" }` or `"current"`. It verifies the ordinary origin signature and two-hour expiry; option tokens and the renewal exception cannot authorize weather. It accepts no caller-supplied coordinates or upstream URL. JSON bodies are limited to 8 KiB with a two-second read deadline and same-origin checks. Responses are `no-store`.

The normalized response contains current conditions, UTC Unix-second hourly samples, the selected IANA time zone, canonical Celsius and m/s units, retrieval time, provider attribution/licence, partial-section metadata, and a request ID. Missing measurements remain null. Current-only scope performs one provider call; full scope makes two separate calls, for current conditions and hourly forecasts. Current/forecast failures can retain the other section. A provider 429 fails the batch and establishes a shared cooldown.

The browser shows current condition, temperature, feels-like temperature, humidity and wind; the next 24 hourly slots; and today's local calendar date plus six days. Weather time and retrieval time are distinct. The unit switch converts canonical data locally and persists only `cwe.units` (`imperial` or `metric`). Storage failures leave session controls usable. Distance controls will follow when distances are displayed.

Full requests may opt into `"hourlyFeelsLike": true` (SCRUM-15). The selected dashboard does so; current-only cards do not. This adds hourly `apparent_temperature` to the existing forecast call, normalized as nullable `feelsLikeC`. Missing values/units stay null; invalid provided units or array alignment make the forecast section unavailable. No current-condition substitution is made. Legacy callers omit the flag and receive the original strict hourly shape without `feelsLikeC`, including when a newer coordinator returns it. Current-only plus the opt-in is invalid. Full scope still reserves/makes two provider attempts; the hourly request now has five variables for opted-in callers. Caps, pacing, timeouts and response-size bounds are unchanged.

The selected dashboard owns one weather observer and shares its result with [forecast attraction suggestions](recommendations.md). Filters, ordering and unit changes make no weather or attraction request.

## Time zones and calculated daily summaries

Open-Meteo is requested with `timeformat=unixtime`, the validated IANA time zone, one past day, and eight forecast days. This buffer covers full local forecast dates across UTC offsets and DST boundaries. Each provider request uses fewer than ten variables and fewer than fourteen days. See [forecast/time documentation](https://open-meteo.com/en/docs) and [call accounting](https://open-meteo.com/en/pricing).

The browser groups instants with reusable `Intl.DateTimeFormat` instances. It does not use a fixed UTC offset, provider daily-boundary timestamps, or the browser's own time zone. Expected coverage is counted per local calendar day, including 23- and 25-hour DST days.

Daily high and low are the maximum/minimum available hourly temperatures; precipitation chance is the maximum available hourly chance, not a daily probability. The displayed condition is the most frequent known hourly code; ties use the first UTC occurrence. Codes are identifiers, never a numeric severity ranking. Missing slots/measurements label the summary as a partial day. Empty data never becomes zero. These are explicitly labelled hourly-based summaries, not provider daily aggregates.

## Refresh, cancellation and privacy

TanStack Query uses a fifteen-minute memory stale time, a foreground-only interval, stale-only focus/reconnect/mount behavior, and no automatic transport retries. Returning from a hidden page refreshes stale data once; fresh data does not refetch. Manual refresh is disabled while fetching or before Retry-After expires. Failed refreshes retain same-origin data with an explicit warning and its original retrieval time.

Query keys include geographic origin and scope in memory. Responses are not reused as another origin's weather. Search/selection changes cancel obsolete requests and ignore superseded results. Old device-origin queries are removed on change. Descriptors, precise coordinates, searches, and weather data never enter browser URLs or persistent browser storage. An expired descriptor is renewed once per query attempt through the existing renewal endpoint, without GPS; a second expiry/failure stops the flow and offers recovery.

## Shared weather accounting

`WEATHER_BUDGET` points to the existing deployed `GeoapifyBudget` Durable Object class in `city-weather-explorer-preview`. The historical export name stays intact to preserve existing namespaces. Weather uses a separate fixed-name instance (`open-meteo-weather-v1`) and separate counter key (`weather-budget-v1`); it does not consume or reset the Geoapify allowance. The class is only a thin host for the separate Geoapify and weather provider modules.

The weather policy reserves two attempts before full lookup or one before current-only lookup, allows one batch in flight with at least one second between batch starts, and caps reserved attempts at 1,000 per UTC day. Failed/partial attempts are not refunded. Provider 429 cooldowns persist across restarts. Only day, count, and next-allowed timestamp are persisted; weather data and coordinates are not. Missing or failed accounting blocks upstream access. Location, weather and nearby requests share the incoming limiter; SCRUM-13 adjusts it to thirty incoming requests per minute to accommodate a dashboard and nearby-city switching, while keeping the independent outbound allowances unchanged.

`WEATHER_LOOKUPS_ENABLED` is enabled for preview mode and disabled in the default/production build. The independent weather flag also applies inside the coordinator. No weather key or paid plan is added. This is a noncommercial portfolio integration; [Open-Meteo terms](https://open-meteo.com/en/terms) and attribution still apply. The UI links Open-Meteo and CC BY 4.0 and identifies calculated summaries.

## Validation and limits

Tests cover current/full scopes, shape/unit/size/deadline checks, missing and partial data, independent budgets, concurrent traffic, persistent cooldowns, Eastern/Pacific date boundaries and DST, renewal, units/storage failures, stale refresh, hidden/focus events, cancellation and narrow-screen behavior. Built-Worker tests use real Durable Object RPC and SQLite with intercepted provider HTTP; CI spends no provider credits.

A bounded standalone Newark provider check confirmed the current response units/Unix timestamp and the extended 216-hour response format. This does not establish deployed weather UI acceptance, nationwide quality, provider latency targets, or free-plan per-request CPU compliance. Those remain deployment/release checks. Subsequent nearby cards and attractions are documented separately; SCRUM-15 adds the optional hourly feels-like extension above.

## Jira story — SCRUM-12

Tracked in [SCRUM-12](https://richiepee0.atlassian.net/jira/browse/SCRUM-12).

**Title:** Display current weather and forecasts for the selected US location

**Story:** As a visitor, I want current conditions, the next 24 hours and a seven-day outlook for my selected city, ZIP or resolved device origin so that I can decide when to go out.

**References:** B06; related B07 units/refresh behavior. FR-04, FR-05, FR-10, FR-11; NFR-06. Depends on the merged location API/search stories.

**Acceptance criteria:**

- Verify signed origins at the Worker boundary and support full/current scope through Open-Meteo.
- Display condition, temperature, feels-like, humidity, wind, units, weather time and retrieval time.
- Show 24 hourly slots and seven local dates, with missing values unavailable and calculated daily summaries labelled.
- Pass Eastern/Pacific and spring/fall DST fixtures, including complete 23/25-hour forecast dates.
- Preserve correctly labelled same-origin data on refresh failure and cancel obsolete location requests.
- Convert °F/°C and wind units without refetching; persist only unit preference and tolerate storage failures.
- Refresh stale weather every fifteen minutes while visible, deduplicate return/focus/reconnect events, renew expired origins once and respect request cooldowns.
- Display provider/licence attribution and keep location-bearing data out of URLs, logs and persistent browser storage.
- Pass contract, runtime, interface and Chromium checks; record deployed live acceptance separately.


SCRUM-18 keeps the seven-day outlook collapsed initially. Its keyboard-operable button exposes expanded state and controls the daily content, which remains unavailable to focus and screen readers while hidden. Toggling requires no fetch and resets for a new selected location. Hourly weather stays available. Quick links reach activities and nearby cities; on mobile the activities section follows weather before the nearby-city comparison.
