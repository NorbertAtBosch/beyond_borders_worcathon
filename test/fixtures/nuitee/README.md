# Nuitee Connect MCP fixtures (2026-12-16)

Endpoint: `https://mcp.connect.nuitee.com/api/mcp` (Streamable HTTP, JSON-RPC 2.0, single-frame SSE answers).

| File | Status |
|---|---|
| `initialize.sse` | RECORDED 2026-12-16: `curl -X POST` of `initialize` (protocolVersion 2025-03-26), no key used. |
| `tools-list.json` | RECORDED 2026-12-16: `curl -X POST` of `tools/list`, no key used (the server answers it without one). Trimmed to `{result:{tools:[{name, annotations, inputSchema}]}}`; descriptions dropped for size, names and schemas kept as received. 133 tools. |
| `tool-error-unauthorized.sse` | RECORDED 2026-12-16: `tools/call search_experience_tours {textSearch:'Lisbon'}` with no key. HTTP 200, `result.isError: true`, text `Error: API request failed: 401 ...`. |
| `hotels-rates.json` | SYNTHETIC (probably close: live hotel searches have produced offers, but still unrecorded) payload of `post_hotels_rates`, following the LiteAPI v3 rates response (`data[].roomTypes[].offerRetailRate`, `hotels[]`) from https://docs.nuitee.com. Includes one unpriced hotel and one hotel without coordinates. |
| `flights-rates.json` | SYNTHETIC — real shape UNRECORDED (run `npm run nuitee:probe` with a real key and record). Payload of `post_flights_rates` (`data[].legs[].segments[]`, `price`), modelled on https://docs.nuitee.com. Includes one unpriced offer. |
| `experiences.json` | SYNTHETIC — real shape UNRECORDED (run `npm run nuitee:probe` with a real key and record). Payload of `search_experience_tours` (`data[]`), modelled on https://docs.nuitee.com. Includes one unpriced item and one without coordinates. |
| `places.json` | SYNTHETIC payload of `get_data_places`. Live hotel searches have produced offers, so it is probably close, but it is still unrecorded. |
| `airports.json` | SYNTHETIC — real shape UNRECORDED (run `npm run nuitee:probe` with a real key and record). Payload of `get_data_flights_airports`. |

Tool names and input schemas are verified (recorded). Response shapes are **unverified**: the published sandbox key returned 401 on every live tool on 2026-12-16, so no real search response could be recorded.

## Re-record recipe
`POST` JSON-RPC bodies with `content-type: application/json` and `accept: application/json, text/event-stream`; add the header `x-api-key: <your key>` for `tools/call`. Extract the `data:` line, parse `result.content[0].text` as JSON and save it as the matching synthetic file. Then update the parsers in `server/search/real/nuiteeParse.mjs` if the real shape differs.

No fixture contains any key. Never commit raw discovery notes that quote the sandbox key.

## Probe
`NUITEE_API_KEY=... npm run nuitee:probe -- --destination Lisbon` calls each of the five search tools once, with the same arguments a live search sends, and prints per tool: the status (`ok` or the error code and HTTP status), the top-level and first-item key names, what the parsers made of it, and a truncated sample (`--max-sample`, default 600 characters). Other options: `--origin`, `--from-iata`, `--to-iata`, `--start`, `--end`, `--adults`, `--children`, `--currency`, `--place-id`. It never prints the key: output is redacted, and only `key: sandbox (sand_…)` or `key: set` is shown. It honours `APP_PROXY_URL` and `HTTP(S)_PROXY`.

The parsers accept several plausible aliases for each field and, when a non-empty payload yields nothing, log its key structure (key names only, never values). Once a real shape is recorded, replace the synthetic file with it and narrow the aliases in `nuiteeParse.mjs`.
