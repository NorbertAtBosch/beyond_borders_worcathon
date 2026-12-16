# Beyond Borders – Travel Agent Prototype Requirements

Status: v0.3 · Scope: first prototype, happy path only · Source: "The Travel Agents Board" (Miro) + product owner answers (2026-12-16)

## 1. Purpose
A web-app travel assistant. The user states a travel need in natural language. The agent asks for missing details, shows 3 options (one of each type), and, after explicit human confirmation, performs a **simulated** booking. The trip then appears in a travel dashboard.

Example prompt: "I need to visit the Boston office next Thursday, stay near the harbor, and keep it under $800."

## 2. Scope
In scope (prototype):
- Flights, hotels and activities.
- Typed input, and optional voice input (speech-to-text through the browser's Web Speech API, see TC-7).
- Clarification, proposal, simulated booking and dashboard (the flow in section 4).
- Local web app on Windows.
- Searching real flight and hotel provider sites in read-only mode.

Out of scope (prototype; roadmap unless stated):
- Real bookings and real payments. No payment details are collected.
- Corporate travel policy. The "Policy Compliant" badge in the mockup is dropped.
- Ground transport (car, train, taxi) as bookable items.
- Failure and recovery paths (partial booking failure, sold out). Happy path only.
- Multi-traveller bookings, accounts, authentication.
- Cloud storage or sync of any kind.

## 3. Platform and Technical Constraints
- TC-1 Web app that runs locally on any Windows computer, one-command start, no cloud deployment.
- TC-2 The agent runtime is the Claude CLI, running on the user's local machine. It needs internet access and a signed-in Claude CLI.
- TC-3 (Changed 2026-12-16: the default source is the Nuitee Connect licensed API; the Playwright providers stay optional.) Playwright is used to interact with real flight and hotel provider sites (no provider APIs), in read-only mode: search and read results only, never purchase, never enter payment data, stop before any checkout. Hotels and activities come from Tripadvisor; activities count as in scope since this change.
- TC-4 Maps and geocoding use free, key-less services: Leaflet with OpenStreetMap tiles for display, Nominatim (or Photon) for place search and geocoding. Respect the Nominatim usage policy (max 1 request/second, proper User-Agent, no bulk use), cache geocoding results locally, and show the required OpenStreetMap attribution in the map UI. Fuzzy phrases such as "near the harbor" are first resolved by the agent to a place name or bounding area, then passed to the geocoder.
- TC-5 Bookings are simulated (see 5.4). Nothing is ever purchased.
- TC-6 Provider access is behind an adapter interface (search, quote, book) so real booking adapters can replace the simulated one later and fixture/fake providers can be used in tests.
- TC-7 Trip data is stored locally only (SQLite or a JSON file on the user's machine). No accounts, telemetry or cloud sync. The only network traffic is the Claude CLI, the provider sites, mcp.connect.nuitee.com (Nuitee Connect, added 2026-12-16), Wikidata (to look up a destination's Tripadvisor id), and OpenStreetMap tiles/geocoding, and Wikipedia and Wikimedia Commons (destination photos, fetched by the local server and cached locally), and Wikipedia (optional grounding for destination facts, via the local server). Exception: optional voice input uses the browser's built-in speech recognition. In Chromium-based browsers (Chrome, Edge) the audio is sent to the browser vendor's speech service. The app shows a one-time notice before first use, and typed input stays fully local.

## 4. User Flow
1. The user types a travel request.
2. The agent fills in everything it can from the request. It derives or proposes dates, defaults to 1 adult and a 1000 EUR budget, and states those assumptions. It asks, using UI controls, only when something essential cannot be inferred.
3. The agent presents 3 options: **cheapest, fastest/most convenient, best fit (balanced)**.
4. The user selects one option and then explicitly confirms. The agent runs the simulated booking.
5. The user sees the trip in the travel dashboard.

## 5. Functional Requirements

### 5.1 Input and context
- FR-1 The user can enter a free-text travel request.
- FR-2 With the user's permission, the app reads the device's location (browser geolocation) and uses it as the default origin. If permission is denied or unavailable, the user enters the origin manually.
- FR-3 Other details (name, home airport, preferences) come from a simple local profile or from questions to the user, stored locally. No payment data.

### 5.2 Clarification
- FR-4 The agent extracts destination, origin, dates, trip length, budget, accommodation preferences, interests and traveller count from the prompt. Today's date is provided so relative dates resolve. Defaults: travellers 1 adult, 0 children; budget 1000 EUR; dates, when they cannot be derived, proposed as a concrete upcoming window (a weekend or about 4 nights, or the stated length). The ready summary states the assumptions so the user can correct them in a follow-up message.
- FR-5 The agent asks a clarifying question, through a rich UI control with free text as fallback, only when an essential field can be neither inferred nor reasonably assumed. Destination, date range and budget are always present in the final request: dates and budget are filled by the defaults in FR-4, and the destination is filled per FR-6.
- FR-6 If the user gives no location, the agent proposes a destination based on the stated travel goal, labelled as an assumption the user can change.

### 5.3 Proposal
- FR-7 The agent shows exactly 3 bundle options, each a flight plus a hotel: cheapest, fastest/most convenient, best fit. Each shows total price, key times, hotel location relative to the requested area and a one-line reason.
- FR-8 The budget is a hard filter. If no bundle fits, the agent says so and offers to adjust the budget. It never silently exceeds it.
- FR-9 The proposal screen shows an editable summary (dates, map, budget, preferences) with "Generate itinerary" and "Refine details" actions.
- FR-10 If two types resolve to the same bundle, the agent shows the next-best distinct bundle so the user still sees 3.

### 5.4 Booking (simulated)
- FR-11 The agent never books without an explicit human confirmation after the user selects an option. The confirm screen shows what will be booked and the total.
- FR-12 On confirmation, the booking runs against the simulated adapter, which returns a fake confirmation number marked as simulated.
  Demo mode (product owner, 2026-12-16): the UI no longer shows the SIMULATED label or sample-data notices; bookings remain simulated internally (`booking.simulated`), references use `BB-XXXXXX`.
- FR-13 Everything in the UI and stored records resulting from a simulated booking is clearly labelled "SIMULATED". It must be impossible to mistake it for a real reservation.
  Demo mode (product owner, 2026-12-16): the UI no longer shows the SIMULATED label or sample-data notices; bookings remain simulated internally (`booking.simulated`), references use `BB-XXXXXX`.
- FR-14 Each booking attempt is written to a local log: request, result, timestamp.
- FR-15 Confirming twice does not create a duplicate booking (idempotent).

### 5.5 Dashboard
- FR-16 After booking, the user sees the trip in a travel dashboard (the "Smart Itinerary Hub" mockup) with a timeline of flight and hotel check-in and a "Next Step" card.
- FR-17 Each timeline item opens a detail view with the simulated confirmation number and its details.
- FR-18 Trips persist locally across app restarts.
- FR-19 Trips show a representative, openly licensed photo of the destination (Wikipedia/Wikimedia Commons) with author, licence and source shown; the illustrated art is the fallback.
- FR-20 The user can speak the travel request (and free-text answers) instead of typing, via a microphone button in the composer. Interim words show while speaking; a second click or Escape stops; the language follows the browser; an optional setting sends automatically after speech ends. The button is hidden when the browser has no speech recognition and disabled with a reason when microphone permission is denied.

### 5.6 Notifications
- FR-21 An in-app notification centre (bell, unread count, list, mark read, clear) stored locally.
- FR-22 After a simulated booking, a 'Trip booked' notification is created immediately with destination, dates and booking reference (`BB-XXXXXX`), and is enriched with 3–5 AI-written historical facts about the destination, labelled as AI-written; failure to get facts never affects the booking.

## 6. Non-Functional Requirements
- NFR-1 No credentials, API keys or personal data are committed to the repo. Secrets live in local environment config.
- NFR-2 Setup on a clean Windows machine takes at most 10 minutes with documented prerequisites (Node, Playwright browsers, Claude CLI).
- NFR-3 The agent shows progress while Playwright searches. First proposal displayed within about 60 s (target).
- NFR-4 The UI matches the two mockups in layout and style (dark theme, tablet-friendly, responsive).
- NFR-5 Playwright automation runs read-only and respects the target sites' terms where possible. Search results may be cached locally, and fixture data is available as a fallback for demos and tests. Where a site's terms restrict automated access, use requires a recorded owner exception (TERMS_REGISTRY).
  - External photo lookups are throttled and cached.

## 7. Risks
- R-1 Selectors on real provider sites change and break the Playwright search. Mitigation: isolate each site behind the adapter interface, keep fixtures and tests.
- R-2 Automated access may violate a provider's terms of use or trigger bot detection. Mitigation: read-only, low request rate, caching, a fixture fallback. Realised: both chosen sites restrict automation; Google shows EU visitors a consent wall and Tripadvisor answers bots with a CAPTCHA. On the product owner's instruction Google's consent wall is accepted automatically (one "Accept all" submit per search, switchable with `GOOGLE_CONSENT`); a failed accept still reports `consent_required`. Other providers report their walls and never bypass them; the CAPTCHA is never bypassed.
- R-3 Search latency may exceed the 60 s target. Mitigation: progress UI, parallel searches, caching.
- R-4 Nominatim geocoding is less precise than commercial services for fuzzy phrases. Mitigation: see TC-4.

## 8. Acceptance Criteria
- AC-1 Given the Boston prompt, the app asks only for missing fields and shows 3 distinct bundles, each within $800 and with a hotel near the harbor.
- AC-2 With location permission granted, the origin is pre-filled. With it denied, the user is asked.
- AC-3 With a prompt lacking a destination, the agent proposes one, labels it an assumption, and the user can change it.
- AC-4 Nothing is booked until the user confirms. Cancelling at the confirm screen leaves no trip in the dashboard.
- AC-5 After confirmation, the trip appears in the dashboard with a visible "SIMULATED" label and a confirmation number.
  Demo mode (product owner, 2026-12-16): the UI no longer shows the SIMULATED label or sample-data notices; bookings remain simulated internally (`booking.simulated`), references use `BB-XXXXXX`.
- AC-6 Restarting the app keeps the saved trips.
- AC-7 The app starts on a clean Windows machine by following the README only.
- AC-8 No Playwright session ever reaches a payment or checkout-submission step.
- AC-9 Booking a trip shows a notification without delaying or failing the booking.

## 9. Roadmap (not in prototype)
real or test-environment booking adapters; payment handling; failure and partial-booking recovery; travel policy; ground transport; accounts and multi-user.

## 10. Open Questions
- Q-D (Changed 2026-12-16: the default provider is now Nuitee Connect, a licensed API with the user's own key; the two sites below remain selectable.) Which flight site(s) and which hotel site(s) should Playwright search? To be chosen by the product owner. Selection criteria: no login required for search, stable markup, acceptable terms of use. Decided 2026-12-16 by the product owner: Google Flights (flights) and Tripadvisor (hotels, activities). Both sites' terms restrict automated access; they run under a recorded owner-accepted exception (see README, Terms exceptions), read-only, throttled, cached, no bypass, with a labelled sample-data fallback.
