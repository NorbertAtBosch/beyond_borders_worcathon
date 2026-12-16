# tripadvisor fixtures (2026-12-16)

User agent used: `BeyondBordersTravelAgent/0.1 (personal prototype; read-only)`. GET only; CAPTCHA not solved.

| File | Source URL | Status |
|---|---|---|
| `datadome-403.html` | `https://www.tripadvisor.com/Hotels-g189158-Lisbon_Lisbon_District_Central_Portugal-Hotels.html` | Recorded 2026-12-16, verbatim 403 DataDome page (778 bytes, contains `captcha-delivery.com`). |
| `wikidata-search-lisbon.json` | `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=Lisbon&language=en&type=item&limit=5&format=json` | Recorded 2026-12-16, verbatim; first hit is Q597. |
| `wikidata-entities-lisbon.json` | `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=Q597&props=claims&format=json` | Recorded 2026-12-16, trimmed to the P3134 claim only ("189158"). |
| `hotels-lisbon-with-ads.html` | Hotels page above (unreachable: DataDome) | SYNTHETIC — replace with a recording. |
| `attractions-lisbon-with-ads.html` | Attractions page for g189158 (unreachable: DataDome) | SYNTHETIC — replace with a recording. |

No real result pages were saved by the person.

## P3134 verification (Wikidata, 2026-12-16)
- Lisbon Q597: P3134 = 189158 ✔
- Vienna Q1741: P3134 = 190454 ✔
- Barcelona Q1492: NO P3134 claim found (expected 187497 not confirmed) — parser tasks must not rely on Barcelona resolving via Wikidata.

## Container markers (synthetic; unverified against live markup)
- Hotels: card `div[data-automation="hotel-card"]`; name `[data-automation="hotel-name"]` (link `/Hotel_Review-g189158-d…`); rating `[data-automation="hotel-rating"]` aria-label; reviews `hotel-reviews`; price `hotel-price` ("€N per night").
- Hotel ads (must never appear in output): sponsored card has `data-automation="sponsoredHeader"` / class `sponsored` / title `AD-SPONSORED Grand Paid Placement Resort`; deal widget `data-automation="partner-prices"` (title `AD-DEAL-WIDGET Compare prices`, links `/Commerce`, "View deal"/"Book now"); banner `#banner-top.ad-slot` (iframe doubleclick, `AD-BANNER-MEGASALE Lisbon Cruise`).
- Attractions: card `div[data-automation="attraction-card"]`; name `attraction-name` (links `/Attraction_Review-…`, `/AttractionProductReview-…`); price `attraction-price` ("from €N").
- Attraction ads: promoted card class `promoted` with `data-automation="promotedLabel"` "Promoted", links `/AttractionProductDetail`, `/AttractionCommerce` (`AD-PROMOTED Luxury Tour`); tile `div.ad-tile` labelled `Ad` (`AD-TILE-LABELLED Lisbon Segway Offer`).
- False-positive guard (organic, keep): `Adam's Heritage Walk` whose text contains "advertised" and "Adam".
