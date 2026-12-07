# Handover: 2026-12-07 — Issue #4 (`feat/4-gee-satellite-provider`)

## Done
- Added typed satellite runtime settings in `backend/app/core/config.py`: `gee_timeout_seconds` (`15.0`), `gee_max_concurrency` (`5`), `gee_cloud_fallback_threshold_pct` (`80.0`), `gee_jrc_forest_fraction_threshold` (`0.05`), and `satellite_cache_ttl_seconds` (`21600`).
- Implemented `backend/app/services/satellite_gateway.py` (exported via `backend/app/services/__init__.py`) and attached lazy `app.state.satellite_provider` in `backend/app/main.py`:
  - `SatelliteProvider` abstract base class + `build_satellite_provider` factory (`"gee"` Phase 1 adapter; commercial providers swap cleanly behind the same interface).
  - `GEESatelliteProvider` computing in a single batched `ee.Dictionary(...).getInfo()` RPC:
    - `JRC/GFC2020/V4` Dec 31, 2020 forest baseline with `.select("Map").unmask(0)` (and `getAsset` type cached per provider instance).
    - `UMD/hansen/global_forest_change_2025_v1_13` (`lossyear >= 21` post-2020 area & max loss year).
    - `projects/radar-wur/raddalert/v1` (`layer == "radd_alert"` guarded safely with `ee.Algorithms.If(size.gt(0), ..., 0)` so zero-tile regions like Sri Lanka never trigger empty-band errors).
    - 6-month cloud-masked Sentinel-2 (`COPERNICUS/S2_SR_HARMONIZED`) median composites for `2020-07-01..2020-12-31` and rolling 6-month 2026 window using `GOOGLE/CLOUD_SCORE_PLUS/V1/S2_HARMONIZED` (`cs_cdf >= 0.60`), `SCL` cloud/shadow exclusion, and `QA60` bitmask, returning HTTPS `getThumbURL` previews.
  - Bounded `asyncio.Semaphore(5)` concurrency in `check_plots_batch`, `15 s` HTTP deadline (`ee.data.setDeadline`) + `asyncio.wait_for` timeout protection returning calm `degraded_timeout`, `>80%` cloud fallback returning `degraded_cloud` with an explicit note while keeping deterministic stats, and PII/secret-redacted `degraded_error` handling.
  - Two-tier cache: bounded in-memory LRU L1 cache (`<1 ms`) backed by persistent Cloud Firestore `satellite_cache/{geometry_hash}` L2 cache matching FRD §6.1 schema (writing only `"ok"` / `"degraded_cloud"` results, never degraded timeout/error states, and isolating Point buffer cache keys when `declared_area_ha` varies).
- Added 10 tests in `backend/tests/test_satellite_gateway.py` covering factory swapping, empty and populated RADD alerts, Firestore L1/L2 cache schema & `<50 ms` repeat reads & TTL expiry, `15 s` timeout calm degradation alongside deterministic WDPA RED verdicts, `>80%` cloud fallback, secret/PII redaction, `Semaphore(5)` batch concurrency, `geometry_hash` parity, lazy app wiring, and coordinate validation.

## Checks Run
- Live GEE + Cloud Firestore verification (Kalutara `[80.12, 6.58]` & Sinharaja `[80.46, 6.41]`):
  - Kalutara: `status=ok`, `jrc_2020_forest=False` (`0.0`), `post_2020_loss_ha=0.0`, `cloud_pct_2020=0.0`, `cloud_pct_2026=0.0`, valid HTTPS `thumb_2020_url` & `thumb_2026_url`.
  - Sinharaja: `status=ok`, `jrc_2020_forest=True` (`1.0`), `post_2020_loss_ha=0.0`, valid HTTPS thumbnail URLs.
  - Repeat L1 cache hit: `cache_hit=True`, `latency_ms=0.142 ms` (`<50 ms`); cross-instance Firestore L2 cache hit: `cache_hit=True`, `latency_ms=522.319 ms` over WAN, with verified `satellite_cache/{geometry_hash}` document keys (`cached_at`, `cloud_pct_2020`, `cloud_pct_2026`, `payload`, `provider`, `thumb_2020_url`, `thumb_2026_url`).
- `.\.venv\Scripts\ruff.exe check backend scripts`: passed (`All checks passed!`, exit 0).
- `AUTH_MODE=test .\.venv\Scripts\pytest.exe backend/tests -v`: **58/58 passed** (exit 0).
- `pnpm --dir frontend lint`, `pnpm --dir frontend typecheck`, `pnpm --dir frontend build`: all passed (exit 0, 6/6 static pages generated).
- Hygiene: `git ls-files backend/data` returned only `backend/data/README.md`.

## Review Outcome
- Parallel blind review (`review_gate.py`, Round 1): **PASS** (`0 must_fix` across Code & FRD and Security & Privacy reviewers).
- Non-blocking `should_fix` refinements applied and re-verified before commit:
  - Enforced `self._max_concurrency` cap inside `GEESatelliteProvider.check_plots_batch` when `max_concurrency` is omitted or exceeds the limit.
  - Cached the resolved `JRC/GFC2020/V4` asset type once per provider instance to avoid an extra `getAsset` RPC on repeat live checks.
  - Validated both longitude and latitude finiteness in `_round_coords_6`.
  - Scoped Point cache storage keys by computed buffer radius when `declared_area_ha` is supplied so differing point areas do not collide while keeping canonical `geometry_hash`.

## Auto-Decided, Pending Review
- **Auto-decided, pending review (1A — Issue #4):** Used a 6-hour (`21600 s`) `satellite_cache_ttl_seconds` default alongside a bounded 256-entry L1 LRU cache in front of Cloud Firestore `satellite_cache` so repeat checks stay `<1 ms` (`<50 ms` requirement) and GEE thumbnail URLs stay fresh.
- **Auto-decided, pending review (2A — Issue #4):** Guarded `projects/radar-wur/raddalert/v1` with `ee.Algorithms.If(size.gt(0), ..., 0)` and `UMD/hansen/global_forest_change_2025_v1_13` as the post-2020 loss source because live Sri Lanka inspection showed zero `radd_alert` tiles currently published over Sri Lanka.
- **Auto-decided, pending review (3A — Issue #4):** Scoped `Point` cache keys with `_r{radius}m` only when `declared_area_ha` is explicitly supplied, preventing buffer-radius collisions across different point areas while keeping `Polygon`/`MultiPolygon` keys identical to `satellite_cache/{geometry_hash}`.

## Proposed Spec / FRD Changes
- None.

## Exact Next Step
- Start **Issue #5 (`feat/5-adk-pipeline-kb`)** or **Issue #6 (`feat/6-vertical-slice-check`)** per Day 1/Day 2 priority in `docs/MILESTONES.md`.
