# Nuitee Connect MCP fixtures (2026-12-16)

Endpoint: `https://mcp.connect.nuitee.com/api/mcp` (Streamable HTTP, JSON-RPC 2.0, single-frame SSE answers).

| File | Status |
|---|---|
| `initialize.sse` | RECORDED 2026-12-16: `curl -X POST` of `initialize` (protocolVersion 2025-03-26), no key used. |
| `tools-list.json` | RECORDED 2026-12-16: `curl -X POST` of `tools/list`, no key used (the server answers it without one). Trimmed to `{result:{tools:[{name, annotations, inputSchema}]}}`; descriptions dropped for size, names and schemas kept as received. 133 tools. |
| `tool-error-unauthorized.sse` | RECORDED 2026-12-16: `tools/call search_experience_tours {textSearch:'Lisbon'}` with no key. HTTP 200, `result.isError: true`, text `Error: API request failed: 401 ...`. |
| `hotels-rates.json` | SYNTHETIC payload of `post_hotels_rates`, following the LiteAPI v3 rates response (`data[].roomTypes[].offerRetailRate`, `hotels[]`) from https://docs.nuitee.com. Includes one unpriced hotel and one hotel without coordinates. |
| `flights-rates.json` | SYNTHETIC payload of `post_flights_rates` (`data[].legs[].segments[]`, `price`), modelled on https://docs.nuitee.com. Includes one unpriced offer. |
| `experiences.json` | SYNTHETIC payload of `search_experience_tours` (`data[]`), modelled on https://docs.nuitee.com. Includes one unpriced item and one without coordinates. |
| `places.json` | SYNTHETIC payload of `get_data_places`. |
| `airports.json` | SYNTHETIC payload of `get_data_flights_airports`. |

Tool names and input schemas are verified (recorded). Response shapes are **unverified**: the published sandbox key returned 401 on every live tool on 2026-12-16, so no real search response could be recorded.

## Re-record recipe
`POST` JSON-RPC bodies with `content-type: application/json` and `accept: application/json, text/event-stream`; add the header `x-api-key: <your key>` for `tools/call`. Extract the `data:` line, parse `result.content[0].text` as JSON and save it as the matching synthetic file. Then update the parsers in `server/search/real/nuiteeParse.mjs` if the real shape differs.

No fixture contains any key. Never commit raw discovery notes that quote the sandbox key.
