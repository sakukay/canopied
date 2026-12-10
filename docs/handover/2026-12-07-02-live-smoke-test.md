# Handover: 2026-12-07 — Issue #2 (`feat/2-live-smoke-test`)

## Done
- Pinned backend dependencies in `backend/requirements.txt`: `google-genai==3.7.0`, `earthengine-api==1.7.55`, `shapely==2.2.0`, `pyshp==3.1.11`, and updated `pydantic==2.14.4` to match `google-genai` requirements.
- Implemented `scripts/smoke_test.py` (`--only`, `--json` CLI flags, secret-redacted `_safe_error`) covering all 4 Hour-0 live dependency checks:
  1. `check_ai_models`: verifies the configured vision, explainer, and assistant model IDs from `Settings` (`.env`) exist in the live `models.list()` catalog.
  2. `check_gee`: initializes Google Earth Engine via configured service account/project, handles `JRC/GFC2020/V4` (`IMAGE` asset with `.unmask(0)` for non-forest pixels), builds a 6-month Cloud Score+ (`cs_cdf >= 0.60`) `COPERNICUS/S2_SR_HARMONIZED` median composite, verifies pixel stats, and generates a live HTTPS thumbnail URL.
  3. `check_firestore`: executes a live Cloud Firestore write, read-back verification, and `finally:` cleanup under `system_telemetry/smoke_test/probes/{probe_id}`.
  4. `check_gis_strtree`: loads git-ignored local HDX ADM4 (`lka_admin4.geojson`) and WDPA Sri Lanka split shapefile zips (`wdpa_lka/*.zip`) into `shapely.STRtree`, verifies Kalutara GN match, Sinharaja WDPA overlap, swapped/ocean coordinate catch, and `< 5 ms` spatial lookup latency.
- Added 5 offline unit tests in `backend/tests/test_smoke_test.py` covering AI catalog verification + secret redaction, GEE `IMAGE`/`IMAGE_COLLECTION` handling, Firestore round-trip + cleanup, and synthetic HDX + zipped WDPA `STRtree` spatial lookups.

## Checks Run
- Live `.\.venv\Scripts\python.exe scripts\smoke_test.py` (exit 0, `OVERALL: PASS`):
  - `AI Models`: `859.948 ms`, `catalog=28`, all 3 `.env` model IDs verified.
  - `Google Earth Engine`: `9551.36 ms`, `asset=JRC/GFC2020/V4 (IMAGE)`, `jrc_mean=0.0`, `s2_scenes=52`, `thumb_ok=True`.
  - `Cloud Firestore`: `2326.946 ms`, `project=modified-voyage-424305-b9`, `round_trip=True`, `cleaned_up=True`.
  - `Local GIS STRtree`: `load=9345.088 ms`, `HDX=14043`, `WDPA=679`, `lookup_mean=0.021 ms`, `lookup_max=0.0684 ms`, `kalutara_gn=Ihala Kudaligama`, `sinharaja=Réserve forestière de Sinharaja`, `ocean_caught=True`.
- `.\.venv\Scripts\ruff.exe check backend scripts`: passed (`All checks passed!`, exit 0).
- `AUTH_MODE=test .\.venv\Scripts\pytest.exe backend/tests -v`: 23/23 passed (`test_config_and_health.py`, `test_firestore_repo.py`, `test_guard.py`, `test_smoke_test.py`).
- `pnpm --dir frontend lint`, `pnpm --dir frontend typecheck`, `pnpm --dir frontend build`: all passed (exit 0, 6/6 static pages generated).
- Hygiene: `git ls-files backend/data` returned only `backend/data/README.md`.

## Review Outcome
- Parallel blind review (`review_gate.py`, Round 1): **PASS** (`0 must_fix` across Code/FRD and Security/Privacy reviewers).
- Non-blocking `should_fix` notes carried forward to Issues #3/#4:
  1. Use case-insensitive `.shx`/`.dbf` member lookup in the production WDPA loader (Issue #3).
  2. Configure an explicit bounded HTTP timeout when initializing/calling Earth Engine in `GEESatelliteProvider` (Issue #4).

## Auto-Decided, Pending Review
- **Approved (1A — Issue #2):** Pinned `pydantic==2.14.4` in `backend/requirements.txt` because `google-genai==3.7.0` requires `pydantic>=2.12.5,<3.0.0`.
- **Approved (2A — Issue #2):** Applied `.unmask(0)` to `JRC/GFC2020/V4` (`Map` band) before `reduceRegion` because live inspection confirmed `JRC/GFC2020/V4` is an `IMAGE` asset whose non-forest pixels are masked (`{'Map': None}` without `.unmask(0)`, `0` on Kalutara and `1` on Sinharaja with `.unmask(0)`). Carry this `.unmask(0)` handling forward into Issue `#4` (`GEESatelliteProvider`).

## Proposed Spec / FRD Changes
- None.

## Exact Next Step
- Start **Issue #3 (`feat/3-deterministic-engine`)**: implement pure Python deterministic modules (`F-04`, `F-05`, `F-07`, `F-08`, `F-09`, `F-11`, `F-14`, `F-17`) covering `A-R-P` math (6 decimals), TRACES geometry + blank-point 4 ha trap, startup `STRtree` loader for HDX ADM4 + WDPA, 8-case Verdict Decision Table, RRISL 3-zone yield + NAR checks, and Sri Lankan 9/12-digit NIC & phone redaction.
