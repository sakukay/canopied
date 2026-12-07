# Handover: 2026-12-07 - Issue #20 (`feat/20-preview-deploy-config`)

## Done
- **Cloud Run Container & Build Ignore (`backend/Dockerfile`, `backend/.dockerignore`, `.dockerignore`):**
  - Added `backend/Dockerfile` (`python:3.12-slim`, non-root `appuser`, installs `backend/requirements.txt`, copies only `app/` and `rule_packs/`, locks `app/data/kb_fts.db` read-only with `chmod 444`, exposes `PORT 8080`, never copies `backend/data/` or `.env*`).
  - Added `backend/.dockerignore` and root `.dockerignore` excluding `backend/data/`, `.venv/`, `tests/`, `.env*`, key files, and shapefiles.
- **Optional Private GCS GIS Bootstrap (`backend/app/core/config.py`, `backend/app/services/gis_bootstrap.py`, `backend/app/main.py`, `backend/requirements.txt`, `.env.example`):**
  - Pinned `google-cloud-storage==3.17.3` in `backend/requirements.txt`.
  - Anchored backend paths to `BACKEND_DIR` in `config.py`, added `AliasChoices("cors_origins", "cors_allow_origins")` so both `CORS_ORIGINS` and `CORS_ALLOW_ORIGINS` work, and added `GIS_DATA_GCS_BUCKET` + `GIS_DATA_GCS_PREFIX` settings with normalization helpers.
  - Added `gis_bootstrap.py` to download required HDX ADM4 (`.geojson`, `.geojson.gz`, or `.zip`) and WDPA polygon archives (`*.zip` or unpacked `*-polygons.{shp,shx,dbf}`) from a private GCS bucket into a `tempfile.TemporaryDirectory`, build `GISIndex.from_data_dir`, and clean up temp files immediately. Enforces path-traversal & zip-slip guards, skips `environment=test`, and falls back cleanly to local `backend/data/` or degraded startup.
- **Firebase App Hosting & Human-Only Deploy Runbook (`frontend/apphosting.yaml`, `docs/DEPLOY.md`):**
  - Added `frontend/apphosting.yaml` for Next.js 15.5 (`minInstances: 0`, `maxInstances: 2`, configurable `NEXT_PUBLIC_API_BASE_URL` and brand vars, zero hardcoded secrets).
  - Added `docs/DEPLOY.md` with step-by-step Windows PowerShell 5.1 human-only instructions for private GCS GIS upload, Secret Manager setup, Cloud Run `asia-south1` rollout (`min-instances 0 / max-instances 2` preview and `min-instances 1` evaluation window), Firebase App Hosting `develop` auto-preview, and CORS origin updates.
- **Tests (`backend/tests/test_gis_bootstrap.py`, `backend/tests/test_config_and_health.py`):**
  - Added unit tests for mocked GCS GIS bootstrap (extraneous file skipping, temp dir cleanup), `.geojson.gz` + nested WDPA `.zip` + path-traversal/zip-slip guards, `load_startup_gis_index` / `create_app` lifespan modes, `CORS_ALLOW_ORIGINS` alias, and Dockerfile/App Hosting config hygiene.

## Checks Run
- `.\.venv\Scripts\ruff.exe check backend scripts`: passed (`All checks passed!`, exit 0).
- `AUTH_MODE=test .\.venv\Scripts\pytest.exe backend/tests -v`: **77/77 passed** (exit 0).
- `pnpm --dir frontend lint`, `pnpm --dir frontend typecheck`, `pnpm --dir frontend build`: all passed (`No ESLint warnings or errors`, `tsc --noEmit` exit 0, 7/7 static pages generated).
- Hygiene: `git ls-files backend/data` returned only `backend/data/README.md`; repository & copy hygiene scan returned `HYGIENE_OK`.

## Review Outcome
- Parallel blind review (`review_gate.py`, Round 1): **PASS** (`0 must_fix` across Code & FRD and Security & Privacy reviewers).
- Non-blocking `should_fix` note: `download_gis_from_gcs` in `backend/app/services/gis_bootstrap.py:155` uses case-sensitive `.removeprefix("gs://")` while `Settings.normalized_gis_gcs_bucket` handles it case-insensitively; safe as-is for runtime and noted for optional cleanup in a future slice.

## Auto-Decided, Pending Review
- **Auto-decided, pending review:** Added `BACKEND_DIR` path anchoring in `backend/app/core/config.py` and `AliasChoices("cors_origins", "cors_allow_origins")` so both existing `CORS_ORIGINS` and `CORS_ALLOW_ORIGINS` env vars work inside Cloud Run without breaking `.env.example` or existing tests.
- **Auto-decided, pending review:** Supported optional `.geojson.gz` HDX ADM4 objects in `backend/app/services/gis_bootstrap.py` and documented gzipping `lka_admin4.geojson` in `docs/DEPLOY.md` to reduce private GCS cold-start download size from ~312 MB to ~55 MB.

## Proposed Spec / FRD Changes
- None.

## Exact Next Step
- Start **Issue #8 (`feat/8-tab1-offline-fix-cards`)**: `IndexedDB` offline draft queue with `<canvas>` JPEG compression, retry-safe sync + Blob auto-purge, 24-hr TTL, 1-tap `Delete saved plots from this phone`, complete secondary i18n captions, Fix Cards, and Land Report export per `docs/MILESTONES.md` (Day 2, Tue 8 Dec, 23:00).
