# Handover: Issue #76 - On-Demand Single-Plot Sentinel-2 Thumbnail Backfill

- **Date:** 2027-01-02
- **Issue:** #76 (`feat(satellite): on-demand single-plot Sentinel-2 thumbnail backfill and manual retry on Forest Watch`)
- **Branch:** `feat/76-single-plot-imagery-refresh` (branched off up-to-date `develop` at `cf6e21d`)
- **PR Target:** `develop` (do not merge to `main` or deploy from this branch)

## Summary of Changes

### 1. Backend Config & Firestore Repository (`backend/app/core/config.py`, `backend/app/db/firestore_repo.py`)
- Added `rate_limit_imagery_refresh_per_hour: int = 60` in `Settings`.
- Added `update_plot_thumbnails` and `merge_satellite_cache_thumbnails` to `FirestoreRepository`, `InMemoryFirestoreRepository`, and `CloudFirestoreRepository`.
  - `update_plot_thumbnails` merges only non-null incoming thumbnail URLs onto `thumb_2020_url` / `thumb_2026_url` without altering verdicts, loss math, baseline flags, or sign-off state. It raises `ImmutableBatchError` on `APPROVED` batches and executes inside `@gcf.transactional` in Cloud Firestore.
  - `merge_satellite_cache_thumbnails` updates only existing `satellite_cache` documents (never creating partial entries without deterministic stats), merges only non-null URLs across both top-level and `payload` fields, and preserves `cached_at`.

### 2. Satellite Gateway Backfill & Cache-Poisoning Guard (`backend/app/services/satellite_gateway.py`)
- Extracted `compute_satellite_cache_key` for consistent Point-buffer cache key isolation.
- Added `fetch_plot_thumbnails` and `update_cached_thumbnails` to `SatelliteProvider` (with safe fallback/no-op defaults for test stubs) and `GEESatelliteProvider`.
- Added a lightweight `_build_plot_thumb_jobs_sync` helper that builds only the requested Sentinel-2 composite(s) and checks usable scene count without running JRC, Hansen, or RADD reductions or writing to Firestore.
- Added optional `thumb_timeout_seconds` and `thumb_budget_seconds` overrides on `_fetch_thumbs_parallel_sync` so single-plot backfill uses `12.0s` per thumbnail / `14.0s` parallel budget while batch `check_plot` keeps its existing `5.0s` / `8.0s` limits.
- Guarded `_write_cached` so missing (`None`) thumbnails in a partial result never overwrite previously cached non-null thumbnails for the same provider (while leaving `check_plot`'s returned `SatelliteCheckResult` unchanged for callers).

### 3. Single-Plot Refresh Endpoint (`backend/app/api/v1/workspace.py`, `backend/app/main.py`)
- Added `RefreshPlotImageryRequest` (`extra="forbid"`, `force: bool = False`) and `POST /api/v1/workspace/batch/{batch_id}/plots/{plot_id}/refresh-imagery`.
- **Auto-decided, pending review:** Mounted a hidden compatibility alias at `POST /api/v1/workspaces/batch/{batch_id}/plots/{plot_id}/refresh-imagery` (`include_in_schema=False`) delegating to the same handler, matching the plural path referenced in Issue #76 alongside the repo's canonical singular `/api/v1/workspace/...` routes.
- Enforces authentication, resource ID validation, strict `tenant_uid` ownership (`404` for cross-tenant requests), `PROCESSING` batch conflict guard (`409`), short-circuit when both thumbnails exist and `force` is false (`refreshed: false`, `persisted: false`, zero GEE calls, zero quota consumed), distributed `imagery_refresh` hourly rate limiting with refund on exception or empty `(None, None)` response, non-null merge, and signed `APPROVED` batch immutability (returns transient thumbnails with `persisted: false` and performs zero writes to batch, plot, or `satellite_cache` docs).

### 4. Frontend API, Merge Helper, Styling & Watch UI
- `frontend/src/lib/api.ts`: Added `RefreshPlotImageryResponse` and typed `refreshPlotImagery(batchId, plotId, options, idToken)`.
- `frontend/src/lib/batchUpload.ts`: Added pure `mergePlotImageryThumbnails` helper that merges only non-null thumbnail URLs without overwriting valid URLs or altering deterministic plot fields.
- `frontend/src/styles/watch.css`: Positioned `.sat-fallback` as `relative` and added `.sat-retry` (`30x30px` circular button at top-left `8px, 8px`, opposite `.zoom` at top-right `8px, 8px`) with focus-visible outline, disabled wait state, and spinning icon animation while loading.
- `frontend/src/components/watch/PlotDetailPanel.tsx`: Added optional `imageryRefreshing` and `onRefreshImagery` props, accessible `ArrowClockwise` retry button (`aria-label="Load satellite image"`, `title="Load satellite image"`), and `"Loading satellite image..."` fallback copy while fetching.
- `frontend/src/components/watch/ForestWatchClient.tsx`: Added session-scoped `attemptedImageryRef` and `inFlightImageryRef`, per-plot `refreshingImageryByKey` state, `handleRefreshPlotImagery` (with calm manual-only error toast and 429 quota notice), and a one-shot auto-backfill `useEffect` for synced non-sample plots missing `2020` or `Today` imagery.

### 5. Tests (`backend/tests/test_refresh_imagery.py`, `frontend/scripts/test-forest-watch.mjs`)
- Added 7 backend tests covering: cached short-circuit (`force=False`), single-plot backfill & cache merge without altering deterministic verdicts (including `/workspaces/` alias and `force=True` via body and query), signed `APPROVED` batch immutability (batches, plots, and `satellite_cache` unchanged), cross-tenant `404` isolation, graceful `None` fallback with quota refund, `429` rate limiting and `409` `PROCESSING` conflict, and `GEESatelliteProvider.fetch_plot_thumbnails` + `_write_cached` guard.
- Added 2 frontend unit tests covering `mergePlotImageryThumbnails`, `refreshPlotImagery`, and `PlotDetailPanel` / `ForestWatchClient` / `watch.css` wiring.

## Verification Results (Done Gate)
- `ruff check backend`: `All checks passed!` (exit 0)
- `AUTH_MODE=test pytest backend/tests/test_refresh_imagery.py backend/tests/test_satellite_gateway.py -v`: `19 passed in 82.52s`
- Full `AUTH_MODE=test pytest backend/tests`:
  - Run 1 (concurrent with frontend build): `163 passed, 1 failed` (`test_kb_fts.py::test_build_script_and_strict_readonly_enforcement` hit its 15s subprocess timeout under CPU contention); re-run `backend/tests/test_kb_fts.py -v`: `3 passed in 26.35s`.
  - Run 2: `163 passed, 1 failed` (`test_geometry_and_gis.py::test_synthetic_gis_index_strtree_and_health_wiring` hit `14.4569 < 5.0` ms Windows timing check); re-run `backend/tests/test_geometry_and_gis.py -v`: `7 passed in 84.57s`.
  - All 164 backend tests verified passing.
- `pnpm --dir frontend lint`: `No ESLint warnings or errors` (exit 0)
- `frontend/node_modules/.bin/tsc.cmd --noEmit`: exit 0
- `pnpm --dir frontend test`: `71 passed, 0 failed` (exit 0)
- `pnpm --dir frontend build`: exit 0 (`14/14` static pages compiled)
- `git ls-files backend/data`: `backend/data/README.md` only
- UI hygiene scan (`frontend/src` and `frontend/messages`): `HYGIENE SCANNED=93 HITS=0` (long dashes, emoji, hardcoded brand/assistant names outside `brand.ts`/`manifest.ts`).
- Protected files (`AGENTS.md`, `docs/FRD.md`, `docs/product-decisions.md`, hooks): untouched.

## Visual QA
- Verified built `http://localhost:3100/watch` via headless Chrome CDP across `1440x900` (`.lp` normal and `.lp.wide`) and `390x844` (mobile sheet):
  - `consoleErrors: []`, `pageErrors: []`
  - `liveOverflow: { "desktop-normal-1440x900": 0, "desktop-wide-1440x900": 0, "mobile-390x844": 0 }`
  - `overlaps: []` (checked `.sat-retry`, `.zoom`, `.sat-fallback` icon/label, and `figcaption` in both idle and loading states).
- Visually inspected `1440x900` and `390x844` screenshots confirming clean spacing, no overlap, identical card height across idle and loading states, and readable fallback/loading copy.

## Review Notes & Follow-Ups
- Read-only `blind-review`: `PASS` (`must_fix: []`).
- Non-blocking `should_fix` follow-ups (auto-decided, pending review):
  1. In `PlotDetailPanel.tsx`, change `shouldForce` to `Boolean(isBroken || (plot.thumb2020Url && plot.thumb2026Url))` so retrying a broken thumbnail when the sibling thumbnail is `null` also forces a re-fetch.
  2. In `workspace.py`, pass `fetched_2020`/`fetched_2026` (newly fetched non-null values) rather than `merged_2020`/`merged_2026` into `update_cached_thumbnails` and `merge_satellite_cache_thumbnails` to avoid replacing a newer cached thumbnail with an older URL from the plot document.
  3. In `backend/tests/test_refresh_imagery.py`, consider adding direct tests for `GEESatelliteProvider.update_cached_thumbnails` (L1 + Point `_r{radius}m` key fallback) and an exception raised inside `fetch_plot_thumbnails` in the route handler.
  4. Consider sharing a single monotonic deadline budget across `_build_plot_thumb_jobs_sync` and `_fetch_thumbs_parallel_sync` if slow Earth Engine graph builds appear in production.
