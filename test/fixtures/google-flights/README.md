# google-flights fixtures (2026-12-16)

User agent used: `BeyondBordersTravelAgent/0.1 (personal prototype; read-only)`. GET only, except that the adapter submits the consent "Accept all" form once per search on the product owner's instruction (`GOOGLE_CONSENT`); no fixture was recorded by following the consent flow.

| File | Source URL | Status |
|---|---|---|
| `consent-redirect.txt` | `https://www.google.com/travel/flights?q=Flights%20from%20FRA%20to%20LIS&hl=en&curr=EUR` | Recorded 2026-12-16: status line + `Location` header (302 to `consent.google.com/c/o?...`). |
| `consent-page.html` | `consent.google.com` | SYNTHETIC — replace with a recording. Contains `Before you continue to Google` and forms with action `https://consent.google.com/save`. Its "Accept all" form drives the accept-path tests; the live markup, button text, hidden fields and cookie name are unverified. |
| `results-fra-lis.html` | `https://www.google.com/travel/flights?q=Flights%20from%20FRA%20to%20LIS&hl=en&curr=EUR` (unreachable: EU consent wall) | SYNTHETIC — replace with a recording. No real pages were saved by the person. |

## Container markers in `results-fra-lis.html`
- Result item: `li.pIav2d` (inside `ul.Rk10dc`) with a `div.JMc5Xc[aria-label]` carrying the full sentence ("From N euros round trip total. Nonstop flight|N stop flight with <Airline>. Leaves <Airport> at HH:MM on <date> and arrives at <Airport> at HH:MM on <date>. Total duration X hr Y min.").
- Next-day arrival: item 3 (Iberia) has `span.bOzv6` "+1" and "Arrives 1 day later".
- Fallback: `AF_initDataCallback({key:'ds:1', data:[...]})` script blob (nested arrays of airline, origin, destination, price).

Parsers are unverified against live markup while these are synthetic.
