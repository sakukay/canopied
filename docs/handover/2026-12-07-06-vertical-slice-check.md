# Handover: 2026-12-07 — Issue #6 (`feat/6-vertical-slice-check`)

## Done
- Added `GISIndex.get_nearby_wdpa_geojson` (`backend/app/domain/gis_index.py`) and `GET /api/v1/plot/nearby-reserves` (`backend/app/api/v1/plot.py`) returning bounded, topology-preserved simplified WDPA reserve polygons (`max_features=20`, `radius_km` clamped `1.0..25.0`, finite coordinate validation, empty `FeatureCollection` when GIS index is unavailable) with `UNEP-WCMC and IUCN, WDPA` attribution.
- Added unit tests for `get_nearby_wdpa_geojson` and `/api/v1/plot/nearby-reserves` in `backend/tests/test_geometry_and_gis.py`.
- Installed and exact-pinned `leaflet@1.9.4`, `@geoman-io/leaflet-geoman-free@2.20.8`, and `@types/leaflet@1.9.23` in `frontend/package.json`.
- Implemented the end-to-end `/check` vertical slice (`frontend/src/lib/api.ts`, `frontend/src/lib/geo.ts`, `frontend/src/components/check/PlotMap.tsx`, `frontend/src/components/check/DeedUploadCard.tsx`, `frontend/src/components/check/VerdictResultPanel.tsx`, `frontend/src/components/check/PlotCheckClient.tsx`, and `frontend/src/app/check/page.tsx`):
  - Interactive Esri World Imagery map with Leaflet-Geoman point/polygon drawing, custom SVG marker icon, nearby WDPA reserve overlay, `.geojson`/`.kml` upload parser (`<= 5 MB` guard), browser GPS capture with calm manual coordinate fallback, and permanent visible attribution (`Esri, Maxar, Earthstar Geographics, OpenStreetMap, EU JRC, WDPA, HDX`).
  - RAM-only deed/permit upload (`<= 5 MB`) connected to `POST /api/v1/plot/intake-document` with masked NIC/phone preview, `Filled by <assistant>. Please check.` tags, `< 0.80` low-confidence highlights, GN centroid map centering, and calm degraded fallback.
  - Full plot audit flow (`POST /api/v1/plot/audit`) displaying Python's locked deterministic verdict banner, measured metrics (`tabular-nums` area, `A-R-P`, HDX GN/DS/District, WDPA reserve distance, 2020 forest baseline, post-2020 canopy loss, RRISL annual capacity), side-by-side 2020 vs today Sentinel-2 composites, trilingual Fix Card + WhatsApp share link, Tier 3 Form `RC123` checklist, and expandable `See how <assistant> checked this` trace, FTS5 citations, and 6-decimal GeoJSON.
  - Responsive mobile PWA-ready layout (`390x844` sticky bottom primary CTA, `48px` tap targets, `15px` mobile inputs, `EN | සිංහල | தமிழ்` switcher synced to `?lang=`).

## Checks Run
- `.\.venv\Scripts\ruff.exe check backend scripts`: passed (`All checks passed!`, exit 0).
- `AUTH_MODE=test .\.venv\Scripts\pytest.exe backend/tests -v`: **72/72 passed** (exit 0).
- `pnpm --dir frontend typecheck`, `pnpm --dir frontend lint`, `pnpm --dir frontend build`: all passed (`No ESLint warnings or errors`, 6/6 static pages generated, exit 0).
- Hygiene: `git ls-files backend/data` returned only `backend/data/README.md`; zero long dashes, zero emoji, and zero hardcoded brand/assistant names in `frontend/src` (outside `brand.ts`) and `frontend/messages`.
- Live end-to-end browser verification on `http://localhost:3001/check` against live FastAPI + GEE (`http://127.0.0.1:8000`):
  - Deed intake (`sample-deed.png`): `POST /api/v1/plot/intake-document` returned HTTP `200`; zero unmasked NIC (`851234567V`) in DOM; handled transient upstream `503` degradation calmly.
  - Plot `(a)` Kalutara (`6.58`, `80.12`, `1.0 ha`, Tier 1): **GREEN** (`CASE_7_PRE_CUTOFF_CLEAN`, `"Forest-free. Ready to keep selling."`), live Sentinel-2 2020 & recent composites HTTP `200`, 13-step trace expanded cleanly.
  - Plot `(b)` Sinharaja (`6.41`, `80.46`, `1.0 ha`): **RED** (`CASE_1_WDPA_OVERLAP`, `"Not ready yet: inside protected forest"`, `0.0 km (Overlap with Sinharaja Forest Reserve)`), nearby WDPA overlay HTTP `200`.
  - Plot `(c)` Kobawaka South, Kalutara (`6.669743`, `80.146496`, `1.0 ha`, Tier 1, `2021/1/RP/04/S/KL/0142`): **AMBER** (`CASE_4_RP_REPLANTING_REVIEW`, `"Needs a quick review: replanting"`, `0.29 ha (2021)` post-2020 loss), live Sentinel-2 composites HTTP `200`.
  - Responsive QA (`1440x900` and `390x844`): zero horizontal overflow (`1424.8px <= 1440px`, `375.2px <= 390px`), permanent map attribution visible, zero console/network errors.

## Review Outcome
- Parallel blind review (`review_gate.py`, Round 1): **PASS** (`0 must_fix` across Code & FRD and Security & Privacy reviewers).
- Applied all 4 non-blocking `should_fix` refinements (`5 MB` map upload size guard in `geo.ts`, `getGeometryCenter` for polygon reserve overlays and A-R-P `fieldBadge` labels in `PlotCheckClient.tsx`, and DOM `textContent` tooltip element in `PlotMap.tsx`), then re-ran `ruff`, `72/72 pytest`, `pnpm typecheck/lint/build`, and hygiene checks cleanly.

## Auto-Decided, Pending Review
- **Approved (1A — Issue #6):** Added a read-only `GET /api/v1/plot/nearby-reserves` endpoint (`radius_km` clamped `1.0..25.0`, `max_features=20`, topology-preserved simplified WDPA polygons with `UNEP-WCMC and IUCN, WDPA` attribution) so `/check` renders protected reserve boundaries around the active plot without exposing bulk WDPA datasets. Include under per-IP rate limiting in Issue `#9`.
- **Approved (2A — Issue #6):** Kept the full static `frontend/messages/{en,si,ta}.json` dictionary expansion for secondary `/check` labels, PWA manifest/Service Worker, and `IndexedDB` offline queue scoped to Issues `#7` and `#8` as planned in `docs/MILESTONES.md`.

## Proposed Spec / FRD Changes
- None.

## Exact Next Step
- Start **Issue #7 (`feat/7-route-b-design-pwa-i18n`)** — Route B design polish for `/`, `/check`, `/watch`, PWA manifest + Service Worker + iOS hint, complete `EN/SI/TA` dictionaries, and baseline screenshot approval into `docs/design-reference/` per `docs/MILESTONES.md`.
