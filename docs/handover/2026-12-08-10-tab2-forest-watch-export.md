# Handover: 2026-12-08 - Issue #10 (`feat/10-tab2-forest-watch-export`)

## Done
- **Pure Deterministic Batch Domain & Shared RAM Multipart (`backend/app/domain/batch.py`, `backend/app/api/ram_multipart.py`, `backend/app/api/v1/plot.py`):**
  - Extracted shared `RamBytesIO` and `RamOnlyMultiPartParser` into `backend/app/api/ram_multipart.py` for reuse across Tab 1 deed intake and Tab 2 field/drone photo inspection.
  - Added deterministic `parse_feature_collection_plots` (enforcing `1..50` features and PII masking), `detect_batch_integrity_issues` (`DUPLICATE_PERMIT`, `OVERLAPPING_BOUNDARY` via `shapely.STRtree`, `COUNTRY_MIXING`), `compute_batch_kpis` (3 directly measured metrics), `evaluate_batch_volume_and_ledger` (RRISL 3-zone yield, NAR, cumulative annual ledger per-plot reuse block > `2,500 kg/ha/yr`), and `build_watchdog_sweep` (ranked WDPA/loss alerts, `wa.me` share URL, zero-PII `anonymized_incident_card`).
- **Async Multi-Plot Batch Audit & Firestore Hardening (`backend/app/services/batch_audit_service.py`, `backend/app/db/firestore_repo.py`, `backend/app/main.py`):**
  - Implemented `BatchAuditService` with bounded `asyncio.Semaphore(<= 5)` concurrency, Firestore-safe `geojson_text` geometry storage, incremental `completed_plots` updates, and clean lifespan shutdown.
  - Added `get_batch_by_idempotency_key` and `get_plot` across `FirestoreRepository` / `InMemoryFirestoreRepository` / `CloudFirestoreRepository`, and wrapped `CloudFirestoreRepository.approve_batch` in `@gcf.transactional`.
- **Tenant-Scoped Workspace Batch, Watchdog, Photo & Export Endpoints (`backend/app/api/v1/workspace.py`):**
  - Implemented `POST /api/v1/workspace/batch/audit` (`202`, `idempotency_key` deduplication, `20/hr` rate limit, `<= 50` plots), `PATCH /batch/{batch_id}/customs`, `PATCH /batch/{batch_id}/plots/{plot_id}/resolution` (403 on `RED` override), `GET /batch/{batch_id}/reserves`, `POST /watchdog/sweep`, and `POST /plot/{plot_id}/inspect-photo` (RAM-only `BytesIO`, MIME allow-list, quota refund on degraded, `auto_approved=False`).
  - Required all three explicit attestations in `BatchSignOffRequest`, validated `batch_id`/`plot_id` path parameters, enforced cumulative annual ledger block on sign-off, added `Area` and 6-decimal validation to TRACES `.geojson` export, enriched `/ledger` with RRISL status labels, and included `kpis`/`volume_check`/KB citations in `/export/dossier`.
- **Tab 2 Supply & Forest Watch Wiring (`frontend/src/lib/batchUpload.ts`, `frontend/src/lib/api.ts`, `frontend/src/components/watch/SupplyWatchClient.tsx`, `frontend/src/components/watch/PlotInspectionModal.tsx`, `frontend/src/components/watch/WatchAuthGate.tsx`):**
  - Added `parseSupplierBatchFile` (GeoJSON & CSV up to 50 plots), `buildSampleBatchAuditRequest`, and `mapBatchStatusToViewModel`.
  - Wired async upload & `Try a sample` progress polling (`Auditing plot X of Y...`), batch switcher, live `Watchdog Sweep` + anonymized JSON export, live 2020/2026 Sentinel-2 thumbnails + RAM-only field photo inspection in `PlotInspectionModal`, live RRISL BOM + Firestore annual ledger on `Volume checks`, and live human sign-off + TRACES GeoJSON / SHA-256 dossier downloads.
  - Resolved the `WatchAuthGate` registration bootstrap race via `onBeforeRegister`.
- **Tests (`backend/tests/test_batch_watch_export.py`, `backend/tests/test_security_and_rate_limits.py`):**
  - Added end-to-end coverage for 20-plot async batch bounded concurrency (`<= 5`), idempotency deduplication, `> 50` plot rejection, duplicate permit/overlap/country-mixing detection, Watchdog ranking & PII stripping, RAM-only field photo inspection, HS `4011` BOM + `NAR`, 2nd-shipment cumulative plot reuse block, TRACES/dossier export, `APPROVED` immutability across `/reset`, explicit 3-attestation sign-off checks, and unauth/cross-tenant isolation on all new endpoints.

## Checks Run
- `.\.venv\Scripts\ruff.exe check backend scripts`: `All checks passed!` (exit 0).
- `$env:AUTH_MODE='test'; .\.venv\Scripts\pytest.exe backend/tests -q`: **89 passed in 26.93s** (exit 0).
- `pnpm --dir frontend lint`, `pnpm --dir frontend typecheck`, `pnpm --dir frontend build`: all passed (`No ESLint warnings or errors`, `tsc --noEmit` exit 0, `7/7` static pages built).
- Hygiene: `git ls-files backend/data` returned only `backend/data/README.md`; frontend copy hygiene passed (`HYGIENE_OK`: zero long dashes, zero emoji, zero hardcoded brand/assistant names outside `brand.ts`).
- Browser QA (`http://localhost:3005`, server stopped after verification):
  - `/watch` (`1440x900` & `390x844`): Auth Gate (`Sign in` & `Create account` tabs) rendered in daylight-only light mode, `48px` tap targets, 0 uncaught console errors, 0 horizontal overflow (`1440px <= 1440px`, `375.2px <= 390px`).
  - `/check` (`390x844`): zero login required, 0 uncaught console errors, 0 horizontal overflow (`375.2px <= 390px`), `/manifest.webmanifest` HTTP 200.
  - `/` (`1440x900`): HTTP 200, 0 uncaught console errors, 0 horizontal overflow.

## Review Outcome
- Parallel blind review (`review_gate.py`, Round 1): **PASS** (`0 must_fix` across Code & FRD and Security & Privacy reviewers).
- Non-blocking `should_fix` notes queued for Issue #11 (`feat/11-embedded-atlas-tools`):
  - Validate `hs_code` has at least 4 digits at the Pydantic boundary in `workspace.py` (`422` instead of `ValueError` in `rrisl.py`).
  - Aggregate `batch_plot_dry_kg` per `plot_key` inside `evaluate_batch_volume_and_ledger` (`backend/app/domain/batch.py`) before comparing against `amber_max` in case two active plots in one batch share a permit.
  - Offload synchronous `self._repo.upsert_plot` / `update_batch` calls via `asyncio.to_thread` and handle `KeyError` calmly in `batch_audit_service.py` if `/reset` deletes an in-flight draft.
  - Wrap `repo.update_batch` / `upsert_plot` inside `sign_off_workspace_batch` in `try/except ImmutableBatchError` (`409`), refund `"audit"` hourly quota on `DuplicateIdempotencyKeyError`, refresh `workspaceBatches` when polling finishes in `SupplyWatchClient.tsx`, and surface inline errors on `onConfirmReplanting` / `onRemoveFromShipment` in `PlotInspectionModal.tsx`.

## Auto-Decided, Pending Review
- **Auto-decided, pending review (1A - Issue #10):** Serialized normalized plot GeoJSON into `"geojson_text"` inside Firestore plot documents (`batch_audit_service.py`) and hydrated `"geometry"` in API responses (`workspace.py`) because Cloud Firestore disallows nested arrays inside document fields.
- **Auto-decided, pending review (2A - Issue #10):** Ran multi-plot background batch audits with `include_ai_explanation=False` (`batch_audit_service.py`) so 20-50 plot batches execute deterministically under bounded GEE concurrency without exhausting `DAILY_GEMINI_CAP`.
- **Auto-decided, pending review (3A - Issue #10):** Removed default `True` values on `attest_original_permit` and `attest_eudr_compliance` in `BatchSignOffRequest`, added `batch_id`/`plot_id` regex validation, and wrapped `CloudFirestoreRepository.approve_batch` in `@gcf.transactional` (completing Issue #9 `should_fix` items).

## Proposed Spec / FRD Changes
- None.

## Exact Next Step
- Start **Issue #11 (`feat/11-embedded-atlas-tools`)**: Implement server-side `POST /api/v1/atlas/assist` with all 8 allowed Google ADK tools, 3 server-enforced hard blocks (GPS invention, verdict softening, sign-off/export), Singlish/Tanglish handling, and wire Tab 1 Speak/Snap bar + Tab 2 Map Command Bar & Docked Inspector Rail (`docs/MILESTONES.md`, Day 3 Wed 9 Dec).
