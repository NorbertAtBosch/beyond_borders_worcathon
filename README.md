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
| `TRAVEL_PROVIDERS` | `fixture` | Comma-separated search providers, e.g. `fixture,wikivoyage` |
| `TRAVEL_GEOCODER` | `nominatim` | `nominatim` or `fixture` |
| `NOMINATIM_URL` | public Nominatim | Geocoder base URL |
| `APP_PROXY_URL` | unset (inherit) | Proxy for all outbound traffic (Claude CLI, geocoder, real providers); `host:port` or `http(s)://[user:pass@]host:port`. Overrides inherited `HTTPS_PROXY`/`HTTP_PROXY`. |

### Proxy

By default the app uses whatever `HTTPS_PROXY` the launching shell has. To use a different proxy for the app only, set `APP_PROXY_URL`, for example in Windows `cmd`:

```
set APP_PROXY_URL=http://localhost:3128
npm start
```

Or uncomment the example line in `start.cmd`. There is no default value.

- It covers the three outbound paths: the `claude` CLI child, the Nominatim geocoder and the Playwright browser of the real providers.
- It replaces the inherited `HTTPS_PROXY`, `HTTP_PROXY` and their lower-case forms. `ALL_PROXY` is left untouched.
- Loopback is never proxied: the CLI and the browser get `NO_PROXY=localhost,127.0.0.1`, and a loopback `NOMINATIM_URL` skips the proxy.
- An invalid value (other scheme, no port, bad port, a path) logs a warning and falls back to the inherited proxy environment. SOCKS proxies are not supported.
- Credentials (`http://user:pass@host:port`) are accepted and redacted in logs and responses.
- At startup the log shows `[proxy] using APP_PROXY_URL http://localhost:3128 (NO_PROXY=localhost,127.0.0.1)`.

## Real providers

Set `TRAVEL_PROVIDERS=fixture,wikivoyage` to add the Wikivoyage activities provider. The default stays `fixture`.

- Real providers are read-only: they only issue GET requests, and any other request is blocked.
- Offers without a price are skipped, and sites that need a cookie-consent click are excluded (they report `consent_required`).
- Attribution is required: each offer carries `details.attribution`, which the chat UI shows. Keep it.

To add a site (flights and hotels only after a named site passes the terms gate):

1. Run the site through the terms gate (`server/search/real/termsGate.mjs`) and proceed only if it passes.
2. Build the adapter in `server/search/real/` with the shared kit, and test it with the adapter contract and a saved fixture page.
3. Register its factory in `server/search/real/index.mjs`.

## Manual check with the real Claude CLI

The automated tests use a fake agent. To check the real thing, make sure `claude` is installed and signed in, then:

1. Run `start.cmd` and open http://127.0.0.1:4173.
2. Type "a weekend in Vienna" and send.
3. Expect clarifying questions (dates, travellers). Answer them and send.
4. Expect a trip summary; press Search and expect flight, hotel and activity results with markers on the map.
5. Add offers to the trip and press Book. Expect a confirmation dialog; after Confirm, a `SIM-` reference marked as simulated. Nothing real is booked or paid.
6. Open the Trips page: the booked trip is listed, also after a reload.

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
