# Handover: 2026-12-07 — Issue #3 (`feat/3-deterministic-engine`)

## Done
- Pinned `pyproj==3.8.0` in `backend/requirements.txt` for WGS84 geodesic polygon area and nearest-reserve buffer distance calculations.
- Implemented all pure Python deterministic domain modules under `backend/app/domain/`:
  1. `pii.py` (`F-17`): masks 12-digit NICs (`1985******78`), legacy 9-digit NICs (`85*****67V`), international `+94`/`0094` phones, and local 10-digit/spaced Sri Lankan phone numbers (`07******89`), provides non-mutating recursive `redact_pii`, and installs `PIIRedactingLogFilter` on root and uvicorn error loggers at app startup.
  2. `arp.py` (`F-04`): `Decimal` `ROUND_HALF_UP` conversion from `A-R-P` to metric hectares at 6 decimals (`1A 2R 20P -> 0.657614 ha`), `ha -> A-R-P` formatting, string parsing, and GPS-vs-Deed tolerance classification (`<=15%` GREEN, `15%-30%` AMBER, `>30%` RED).
  3. `permit.py` (`F-05`): deterministic RDD permit regex decoder (`NP`/`RP`, year, `S`/`E`, district code) and 4-way consistency cross-check with transparent human-buyer verification notice.
  4. `geometry.py` (`F-07`): EU TRACES NT v3.0 GeoJSON validator enforcing `EPSG:4326`, `[lon, lat]` coordinate order (catching swapped Sri Lanka coordinates), 6-decimal coordinate precision, closed rings, self-intersection detection and safe `make_valid` repair, `>=0.1 ha` minimum area, `>4.0 ha` polygon requirement, blank-point `4 ha` trap detection (User Manual p. 30), and FeatureCollection file size / producer count caps.
  5. `gis_index.py` (`F-08`, `F-09`): startup `shapely.STRtree` index over git-ignored local HDX ADM4 (`lka_admin4.geojson`) and WDPA Sri Lanka reserves (`wdpa_lka/*.zip` with case-insensitive `.shx`/`.dbf` lookup, `SITE_ID`/`WDPAID`, `NAME_ENG`/`NAME`/`ORIG_NAME`), resolving District/DS/GN and ocean/swapped coordinate traps in `<5 ms`, returning deterministic `RED` on WDPA overlap, and computing exact WGS84 geodesic reserve distance (`km`).
  6. `verdict.py` (`F-11`): deterministic evaluator for all 8 cases in `backend/rule_packs/EUDR_SL_RUBBER_2026.json`, frozen `VerdictResult` / `ExplainedVerdict` models, and `attach_explanation` stripping any attempted verdict override fields from external explanation payloads.
  7. `rrisl.py` (`F-14`): BOM natural rubber ratio resolution (`4001`, `4011`, `4013`, `4015`), annualized & cumulative dry-rubber yield checks against RRISL 3-zone thresholds (`<=1500` GREEN, `1500-2500` AMBER, `>2500` RED), and mandatory `NAR` item-count enforcement for HS `4011` and `4013`.
- Wired optional `GISIndex` startup loading into `backend/app/core/config.py` (`load_gis_on_startup`) and `backend/app/main.py` (`create_app(..., gis_index=...)`, skipped automatically when `environment == "test"` unless injected).
- Added 25 new unit and live-GIS tests across `test_arp_and_permit.py`, `test_geometry_and_gis.py`, `test_verdict_table.py`, and `test_rrisl_and_pii.py`.

## Checks Run
- `.\.venv\Scripts\ruff.exe check backend scripts`: passed (`All checks passed!`, exit 0).
- `AUTH_MODE=test .\.venv\Scripts\pytest.exe backend/tests -v`: **48/48 passed** (exit 0), including live local `test_real_sri_lanka_hdx_and_wdpa_strtree_under_5ms` against 14,043 HDX GN polygons and 679 WDPA reserves (`<5 ms` query latency).
- `pnpm --dir frontend lint`, `pnpm --dir frontend typecheck`, `pnpm --dir frontend build`: all passed (exit 0, 6/6 static pages generated).
- Hygiene: `git ls-files backend/data` returned only `backend/data/README.md`.

## Review Outcome
- Parallel blind review (`review_gate.py`, Round 1): **PASS** (`0 must_fix` across Code & FRD and Security & Privacy reviewers).
- All 6 non-blocking `should_fix` suggestions were addressed before commit:
  - Applied `CASE_8_PAPERWORK_OR_BOUNDARY_REVIEW` for 15%-30% area gaps even when `jrc_2020_forest=True` and cross-checked `loss_year >= permit_year` in `verdict.py`.
  - Installed `PIIRedactingLogFilter` at FastAPI app startup (`main.py`) and broadened Sri Lankan landline/international phone spacing patterns (`pii.py`).
  - Re-validated repaired geometries after 6-decimal rounding (`geometry.py`) and guarded multi-GN intersection calls against unvalidated input geometries (`gis_index.py`).

## Auto-Decided, Pending Review
- **Auto-decided, pending review (1A — Issue #3):** Pinned `pyproj==3.8.0` in `backend/requirements.txt` for WGS84 geodesic area and buffer distance calculations.
- **Auto-decided, pending review (2A — Issue #3):** Added a static 2-letter Sri Lankan district code map (`DISTRICT_CODE_MAP`) in `backend/app/domain/permit.py` (supporting `KL`, `KG`, `RT`/`RP`, `GL`, `MT`, etc.) to cross-check voluntary RDD permit codes against HDX district names.
- **Auto-decided, pending review (3A — Issue #3):** Skipped automatic `backend/data/` loading in `create_app()` when `environment == "test"` unless an explicit `gis_index` is passed, keeping unit tests fast and CI-compatible where `backend/data/` is absent.

## Proposed Spec / FRD Changes
- None.

## Exact Next Step
- Start **Issue #4 (`feat/4-gee-satellite-provider`)**: implement `SatelliteProvider` abstraction and `GEESatelliteProvider` (`F-10`) using `JRC/GFC2020/V4` (with `.unmask(0)`), post-2020 tree-cover loss, 6-month cloud-masked 2020/2026 Sentinel-2 median composites (`cs_cdf >= 0.60`), bounded HTTP timeout, >80% cloud / 15 s timeout calm fallback, and Firestore `satellite_cache`.
