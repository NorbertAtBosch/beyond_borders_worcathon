# Travel agent prototype

A local web app: describe a trip, the Claude CLI turns it into a structured request, fixture search results appear on a map, and "Book" creates a **simulated** booking only. No real payment or sign-in happens.

## Start

On Windows run `start.cmd` (needs Node.js 20+; the `claude` CLI is needed for the agent). Or:

    npm install
    npm start

The app listens on http://127.0.0.1:4173 only.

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
| `TRAVEL_PROVIDERS` | `fixture` | Comma-separated search providers |
| `TRAVEL_GEOCODER` | `nominatim` | `nominatim` or `fixture` |
| `NOMINATIM_URL` | public Nominatim | Geocoder base URL |

## Manual check with the real Claude CLI

The automated tests use a fake agent. To check the real thing, make sure `claude` is installed and signed in, then:

1. Run `start.cmd` and open http://127.0.0.1:4173.
2. Type "a weekend in Vienna" and send.
3. Expect clarifying questions (dates, travellers). Answer them and send.
4. Expect a trip summary; press Search and expect flight, hotel and activity results with markers on the map.
5. Add offers to the trip and press Book. Expect a confirmation dialog; after Confirm, a `SIM-` reference marked as simulated. Nothing real is booked or paid.
6. Open the Trips page: the booked trip is listed, also after a reload.
