# Travel agent prototype

A local web app: describe a trip, the Claude CLI turns it into a structured request, search results from Nuitee Connect (a licensed API, your own key; the scraped sites are optional) with an offline catalogue as a fallback appear on a map, and "Book" creates a booking record only. No real payment or sign-in happens.

**Demo mode:** bookings are still never real (no payment, no provider call), but the UI shows no "simulated" or "sample data" labels, at the product owner's request (2026-12-16). The internal flags `booking.simulated` and `details.sampleData` remain.

## Start

On Windows run `start.cmd` (needs Node.js 20+; the `claude` CLI is needed for the agent). Or:

    npm install
    npm start

The app listens on http://127.0.0.1:4173 only.

With corporate proxy, e.g. using px:

$env:APP_PROXY_URL = "http://localhost:3128"; .\start.cmd

## Test

    npm test            # unit + integration
    npm run test:e2e    # Playwright (Chromium)

## Configuration (environment variables)

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `4173` | Server port |
| `CLAUDE_CMD` | `claude` | Claude CLI command |
| `CLAUDE_MODEL` | CLI default | Model passed to the CLI |
| `TRAVEL_AGENT_RUNTIME` | `claude` | `claude` or `fake` |
| `TRAVEL_PROVIDERS` | `nuitee` | Comma-separated search providers; `google-flights`, `tripadvisor`, `wikivoyage` and `fixture` are also selectable |
| `NUITEE_API_KEY` | unset | API key for Nuitee Connect; never commit it; sandbox or production, the key decides. Without it searches report `missing_api_key` and offline catalogue offers fill in |
| `NUITEE_GUEST_NATIONALITY` | `DE` | Two-letter guest nationality sent with hotel rate searches; an invalid value is ignored |
| `TRAVEL_FALLBACK` | `fixture` | Offline catalogue fallback when a real provider returns nothing: `fixture` or `none` |
| `GOOGLE_CONSENT` | `accept` | Google Flights submits Google's "Accept all" cookie consent once per search (product owner's instruction); any other value reports `consent_required` instead |
| `TRAVEL_GEOCODER` | `nominatim` | `nominatim` or `fixture` |
| `TRAVEL_PHOTOS` | `wikimedia` | `wikimedia` (bundled + live), `bundled` (bundled set only, offline), `fixture` (offline sample: Porto only) or `off` (no photos) |
| `TRAVEL_FACTS_GROUNDING` | `wikipedia` | `wikipedia` (ground destination facts on the English Wikipedia history extract) or `off` |
| `NOMINATIM_URL` | public Nominatim | Geocoder base URL |
| `APP_PROXY_URL` | unset (inherit) | Proxy for all outbound traffic (Claude CLI, geocoder, real providers); `host:port` or `http(s)://[user:pass@]host:port`. Overrides inherited `HTTPS_PROXY`/`HTTP_PROXY`. |

### Proxy

By default the app uses whatever `HTTPS_PROXY` the launching shell has. To use a different proxy for the app only, set `APP_PROXY_URL`, for example in Windows `cmd`:

```
set APP_PROXY_URL=http://localhost:3128
npm start
```

Or uncomment the example line in `start.cmd`. There is no default value.

- It covers the outbound paths: the `claude` CLI child, the Nominatim geocoder, destination photos (Wikipedia/Wikimedia Commons), destination facts (Wikipedia history extract) and the Playwright browser of the real providers.
- Server-side HTTP goes through `server/net/outboundFetch.mjs` (allow-listed hosts, GET only, timeout, size cap).
- Nuitee uses its own POST client (`server/search/real/nuiteeMcp.mjs`). It honours `APP_PROXY_URL`, or else the inherited `HTTPS_PROXY`/`HTTP_PROXY`/`NO_PROXY` (this client, plus `outboundFetch` for photos and facts only; the geocoder keeps its behaviour).
- It replaces the inherited `HTTPS_PROXY`, `HTTP_PROXY` and their lower-case forms. `ALL_PROXY` is left untouched.
- Loopback is never proxied: the CLI and the browser get `NO_PROXY=localhost,127.0.0.1`, and a loopback `NOMINATIM_URL` skips the proxy.
- An invalid value (other scheme, no port, bad port, a path) logs a warning and falls back to the inherited proxy environment. SOCKS proxies are not supported.
- Credentials (`http://user:pass@host:port`) are accepted and redacted in logs and responses.
- The Chromium of the real providers uses `APP_PROXY_URL` at launch, including the Wikidata lookup.
- At startup the log shows `[proxy] using APP_PROXY_URL http://localhost:3128 (NO_PROXY=localhost,127.0.0.1)`.

## Real providers and terms gate

`TRAVEL_PROVIDERS` defaults to `nuitee`. Select the scraped providers explicitly, e.g. `TRAVEL_PROVIDERS=google-flights,tripadvisor,wikivoyage`, or add `fixture`.

| Provider id | Kinds | What it reads | Known limitations |
| --- | --- | --- | --- |
| `nuitee` | flights, hotels, activities | Nuitee Connect MCP search tools (licensed API, your key) | Response parsers are unverified (synthetic fixtures); search only, never books |
| `google-flights` | flights | Server-rendered HTML of `www.google.com/travel/flights?q=...` | EU visitors are redirected to a consent wall, which the adapter accepts once per search (product owner's instruction, `GOOGLE_CONSENT`); the browser is allowed to GET the consent hosts for this, and if accepting fails or is switched off: `consent_required`. Results loaded only by script: `upstream_unavailable`. The trip needs an origin, otherwise the provider is skipped. |
| `tripadvisor` | hotels, activities | Hotel and attraction list pages for the destination | DataDome answers bots with a CAPTCHA: `blocked`. The destination's geo id comes from Wikidata property P3134. Sponsored (ad) listings are excluded. |
| `wikivoyage` | activities | Wikivoyage article listings (CC BY-SA 4.0) | Few listings carry a price; unpriced ones are skipped. |

Common rules:

- Scraped providers are read-only: GET only; `nuitee` may call only its allow-listed search tools (booking tools are refused before any request).
- Offers without a price are skipped. The app does not click consent walls, except Google's (product owner's instruction, `GOOGLE_CONSENT`), and never solves a CAPTCHA.
- Attribution is required: each offer carries `details.attribution`, which the chat UI shows. Keep it.

Error codes are reported per provider. The chat shows a "Some providers could not be searched" notice naming each provider and its cause: `consent_required` (cookie consent could not be accepted), `blocked` (bot check), `upstream_unavailable` (no results right now), `rate_limited` (also HTTP 429), `missing_api_key` (no key set), `unauthorized` (key rejected, 401/403), `adapter_timeout`, `read_only_violation`, `browser_missing` (run `npx playwright install chromium`) and `terms_not_cleared`. Any other failure shows a generic "failed".

Fallback: when a real provider serves a kind (flights, hotels, activities) but no real offer of that kind came back, offline catalogue offers from the `TRAVEL_FALLBACK` provider fill it in. They are flagged `details.sampleData` internally; the chat shows no label (demo mode). With `TRAVEL_FALLBACK=none` nothing is filled in. There is no fallback when `fixture` is itself a provider. A failing fallback never fails the search.

Parsers are unverified against live markup. The Google Flights results page and the Tripadvisor hotel and attraction pages could not be recorded (consent wall, CAPTCHA), so those fixtures are SYNTHETIC; only the consent redirect, the DataDome 403 page and the Wikidata responses are recorded. Replace them with pages saved from your own browser. The Nuitee tool list is recorded, but its hotel, flight and experience responses are SYNTHETIC because no working key was available (see `test/fixtures/nuitee/README.md`).

### Terms exceptions

Both sites' terms restrict automated access. They run under a recorded owner exception in `TERMS_REGISTRY` (`server/search/real/termsGate.mjs`).

| Provider | Verdict | Reviewed on | What the terms say | Accepted by and reason | Mitigations |
| --- | --- | --- | --- | --- | --- |
| `google-flights` | restricted | 2026-12-16 | Google's terms forbid using automated means to access content in violation of machine-readable instructions such as robots.txt. `/travel/flights/search`, `/s/` and `/booking` are disallowed; `/travel/flights?q=` is not. | Product owner, 2026-12-16: chose these sites for a local personal prototype | Read-only (GET only, JavaScript disabled, no form or POST, except one consent POST to consent.google.com / consent.youtube.com per search on the product owner's instruction); throttled to one page every 3 s per provider; cached 30 min per search with a 10 min cool-down after a block; no login, consent cookie kept only for one search, no CAPTCHA solving, no stealth or bot-detection bypass; honest user agent; robots.txt-disallowed paths never requested; labelled sample-data fallback when blocked |
| `tripadvisor` | restricted | 2026-12-16 | Tripadvisor's terms forbid robots, spiders, scrapers, AI systems or other automated means to access, copy or collect the Services without written permission, and violating robot exclusion headers. robots.txt disallows `/Search`, `/data` and partner paths; `/Hotels-g...` and `/Attractions-g...` are not disallowed. | Product owner, 2026-12-16: chose these sites for a local personal prototype | Same as Google Flights, without the consent POST: GET only, no form or POST, no cookies kept, no consent click |

`wikivoyage` and `wikidata` have verdict `allowed` (open licences) and need no exception.

### Licensed APIs

`nuitee` is `access: licensed-api`, verdict `allowed`: access is licensed with your own key, so it is not scraping and needs no owner exception. It is recorded in the same table; the scraped rows are unchanged.

To add a site:

1. Read its terms and robots.txt. If they permit automated read access, the verdict is `allowed`.
2. If they restrict it, the verdict is `restricted` and the site may run only with an `ownerException` in its `TERMS_REGISTRY` entry naming who accepted it (`acceptedBy`), when (`acceptedOn`), why (`reason`) and the `mitigations`. Never mark a restricted site `allowed`. `blocked` is never usable. The gate throws `terms_not_cleared` otherwise.
3. The site must not need a login or a consent click (unless the product owner explicitly allows a consent submit for that provider; currently Google Flights only). Use GET only (the one exception is that owner-approved consent POST), and skip offers without a price.
4. Add the `TERMS_REGISTRY` entry (verdict, license, attribution, reviewedOn), then build the adapter in `server/search/real/` with the shared kit.
5. Add a recorded fixture and tests with the adapter contract, and register the factory in `server/search/real/index.mjs`.

## Voice input

The chat composers have an optional microphone button for speaking instead of typing.

- Browser support: Chrome and Edge. Firefox has no speech recognition, so the button is hidden there.
- Network: in these browsers the audio goes to the browser vendor's speech service. A one-time notice is shown before first use. The app itself sends nothing.
- Auto-send: tick "Send when I stop speaking" to send the request when speech ends.
- Blocked microphone: the button is disabled with a reason. Re-enable the microphone in the browser's site settings for this page.
- Preferences (notice accepted, auto-send) live in localStorage under `bb.voice.v1`.
- The tests use a stubbed recognizer.

## Look and feel

- The UI uses system fonts only (no web fonts, no external CSS) and two themes, light and dark, with the toggle in the app bar.
- Glass surfaces fall back to opaque ones in browsers without `backdrop-filter`.
- All motion stops under the OS "reduce motion" setting.
- Text contrast is checked by `test/unit/web-styles.test.mjs`. To change colours, edit the tokens at the top of `web/styles.css` and run `npm test`.

## Manual check with the real Claude CLI

The automated tests use a fake agent. To check the real thing, make sure `claude` is installed and signed in, then:

1. Run `start.cmd` and open http://127.0.0.1:4173.
2. Type "a weekend in Vienna" and send.
3. Expect clarifying questions (dates, travellers). Answer them and send.
4. Expect a trip summary in the chat; the search starts on its own (a loading panel, then flight, hotel and activity results with markers on the map). Without `NUITEE_API_KEY`, expect a "Some providers could not be searched" notice saying Nuitee Connect has no API key set; offline catalogue offers fill in.
5. Add offers to the trip and press Book. Expect a confirmation dialog; after Confirm, a `BB-` reference. Nothing real is booked or paid.
6. Open the Trips page: the booked trip is listed, also after a reload.
7. After booking, the bell shows 1 unread; the notification fills in AI-written facts.
8. Optional: click the microphone, accept the notice, say "a weekend in Vienna"; the words appear in the input. Tick "Send when I stop speaking" to send by voice.

### Troubleshooting the agent

When a turn fails, the server log has one line, `[agent] turn failed: code=<code> reason=<reason> <detail>`, that names the cause. The page shows a matching message. The reasons:

- `not_signed_in`: run `claude` once in a terminal and sign in.
- `network`: the CLI could not reach the Claude API. Check your connection and your proxy settings. Unless `APP_PROXY_URL` is set, the server inherits `HTTPS_PROXY` from its environment, and a corporate proxy that refuses the tunnel (`ERR_PROXY_TUNNEL`) shows up as `reason=network`. If the shell-level proxy fails that way, set `APP_PROXY_URL=http://localhost:3128` (see Proxy). Fix the proxy credentials or allow-list, or test with `echo hi | claude -p` in the same shell.
- `model_unavailable`: check `CLAUDE_MODEL`, or unset it to use the CLI default.
- `rate_limited`: wait a moment and try again.
- `cli_incompatible`: update Claude Code.
- `spawn_failed`: check `CLAUDE_CMD` and your Claude Code installation.
- `cli_error` or no reason: read the detail in the log.

A reply the app cannot parse is logged as `[agent] reply rejected …` with the start of the reply.

## Notifications

The bell in the app bar opens the notification centre: an unread count, a list, mark as read and clear.

- Notifications are stored in localStorage under `bb.notifications.v1`, in this browser only. The newest 50 are kept.
- After a booking a "Trip booked" notification appears at once (destination, dates and the `BB-` reference).
- The notification is then filled in place with 3 to 5 historical facts about the destination. The Claude CLI writes them, they are labelled AI-written, and they are optionally grounded on the English Wikipedia history extract (`TRAVEL_FACTS_GROUNDING`), fetched through the app proxy.
- Facts never block or fail a booking: if they cannot be fetched, the notification stays without them.
- For developers: `notify({kind, title, body, facts})` adds a notification.

## Destination photos

Trips list, trip detail and the chat summary show a real, openly licensed photo of the destination, not an AI-generated image.

- A bundled set of 13 European cities (1 hero photo + 3 landmarks each) is committed under `data/photos/`.
- Lookup order: bundled set, then the disk cache, then live Wikimedia (the Wikipedia lead image, then a Wikimedia Commons search).
- Only free licences and bitmaps are used. When no photo exists, an honest per-city tile replaces generic SVG art.
- The server fetches live photos through the app proxy, validates them and caches them in `.cache/photos/` (delete the folder to refresh). A non-image answer is cached as a miss for only 10 minutes.
- Inherited `HTTPS_PROXY`/`HTTP_PROXY` (with `NO_PROXY`) are honoured for photos and facts when `APP_PROXY_URL` is not set.
- `npm run photos:fetch` (re)builds the bundled set from Wikimedia; it needs a proxy (`APP_PROXY_URL` or an inherited `HTTPS_PROXY`).
- Attribution (author, licence, source) is shown on every photo and must be kept.
- `TRAVEL_PHOTOS` modes: unset or `wikimedia` = bundled + live; `bundled` = bundled set only (offline, deterministic, used by the e2e tests); `fixture` = offline test sample (Porto only); `off` = no photos at all.
