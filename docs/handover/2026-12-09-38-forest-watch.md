# Slice Handover - Issue #38 (UI Redesign Slice 3 - Forest Watch)

Date: 2026-12-09
Branch: `feat/38-forest-watch`
Target: `develop` (Closes #38)

## Summary of Changes

### Backend
- `backend/app/db/firestore_repo.py`: Added `delete_batch` on `InMemoryFirestoreRepository` and `CloudFirestoreRepository`, and wrapped `update_batch` and `delete_batch` in `@gcf.transactional`.
- `backend/app/domain/batch.py`: Added `inside_protected_forest_ha` calculation in `compute_batch_kpis` and collision-free `existing_plot_ids` / `index_offset` options in `parse_feature_collection_plots`.
- `backend/app/services/batch_audit_service.py`: Added `_format_owner_name` to preserve full `owner_name` inside workspace views (with Sri Lankan NIC/phone masking) and added `start_append_plots_audit` / `_run_append_job` to append plots and recompute batch `integrity_issues` and KPIs.
- `backend/app/api/v1/workspace.py`: Added additive workspace endpoints `POST /api/v1/workspace/batches` (201), `PATCH /api/v1/workspace/batch/{batch_id}` (200 / 409 on `APPROVED` or `PROCESSING`), `DELETE /api/v1/workspace/batch/{batch_id}` (200 / 409 on `APPROVED` or `PROCESSING`), and `POST /api/v1/workspace/batch/{batch_id}/plots` (202 / 409 / 422 above 50 plots), plus HTTP 400 validation blocking sign-off of 0-plot batches.
- `backend/tests/test_batch_watch_export.py` & `backend/tests/test_security_and_rate_limits.py`: Added regression tests covering group CRUD, plot appending, full `owner_name` preservation, empty-group sign-off rejection (400), `PROCESSING` delete rejection (409), and cross-tenant/unauthenticated isolation (401/404).

### Frontend
- Replaced legacy Supply Watch UI with Forest Watch across `/watch`:
  - Scoped prototype design tokens and layout in `frontend/src/styles/watch.css` and `frontend/src/app/globals.css` (including desktop `1440x900`, compact laptop `1280x800`, and mobile PWA `390x844` bottom-sheet breakpoints).
  - Implemented `WatchAuthGate.tsx`, `ForestWatchClient.tsx`, `WatchForestMap.tsx`, `WatchMiniMap.tsx`, `PlotDetailPanel.tsx`, `AddPlotPanel.tsx`, `UploadPlotsModal.tsx`, `VolumeChecksView.tsx`, and `ExportSignOffView.tsx`; updated `watch/page.tsx` and `AppHeader.tsx`.
  - Updated typed API and helper modules (`lib/api.ts`, `lib/batchUpload.ts`, `lib/sampleWatchData.ts`, `lib/landReport.ts`) with group CRUD/append clients, CSV/multi-file merge, `inside_protected_forest_ha`, full `owner_name` mapping, offline NIC/phone masking, and PDPA/Forest Dept Watchdog summary formatters.
  - Deleted superseded legacy components: `SupplyWatchClient.tsx`, `AssistantInspectorRail.tsx`, and `PlotInspectionModal.tsx`.
  - Added `frontend/scripts/test-forest-watch.mjs` and updated `frontend/scripts/test-atlas-chat.mjs`.

## Autonomous Decisions (Auto-decided, pending review)
- Auto-decided, pending review: Kept backend group CRUD and append routes strictly additive under `/api/v1/workspace/*` so existing Plot Check and batch export contracts remain untouched.
- Auto-decided, pending review: Preserved full `owner_name` in private tenant workspace responses while masking Sri Lankan 9/12-digit NICs and phone numbers, and kept `owner_name` and `permit_code` stripped from Watchdog Sweep responses, TRACES GeoJSON exports, and Forest Dept / RDD Watchdog summaries.
- Auto-decided, pending review: Applied client-side `maskOfflineOwnerPii` on local offline fallback plots created when backend sync is unavailable.
- Auto-decided, pending review: Added a dedicated `"preview"` `WatchDraftMode` so farmer GeoJSON/KML uploads render on the map during `AddPlotPanel` without turning the cursor into an active crosshair pin-drop mode.
- Auto-decided, pending review: Kept the pre-existing backend Atlas topic-guard behavior seen on `"Why is RT-KAL-011 not ready?"` deferred to Issue #35 per `docs/ui-redesign-plan.md` rather than altering the Atlas agent outside this slice.
- Auto-decided, pending review: Logged Round 2 advisory `should_fix` polish items for follow-up hardening before launch freeze (removing duplicate `PROCESSING` guard and tailoring 409 detail text in `workspace.py`, transactional `transaction=` read on plot deletion in `CloudFirestoreRepository.delete_batch`, showing `.lockmsg` in `ExportSignOffView.tsx` for volume/NAR blockers, adding `mountedRef` guards inside `loadBatchById`, forcing `"new"` upload target when offline in `UploadPlotsModal.tsx`, and adding `MultiPolygon` support to `WatchForestMap.tsx` draft preview).

## Verification

### Done Gate (Executed after final edit)
- `ruff check backend`: All checks passed (exit 0)
- `AUTH_MODE=test pytest backend/tests -q`: 105 passed in 58.45s (exit 0)
- `pnpm --dir frontend lint`: No ESLint warnings or errors (exit 0)
- `pnpm --dir frontend typecheck`: passed (exit 0)
- `pnpm --dir frontend test`: 29 passed, 0 failed (exit 0)
- `pnpm --dir frontend build`: Next.js production build compiled cleanly; 8 static pages generated (`/watch` 101 kB, exit 0)
- `git ls-files backend/data`: `backend/data/README.md` only
- Copy and brand hygiene check: zero long dashes (`U+2013`/`U+2014`), zero emoji, zero hardcoded UI brand strings outside `brand.ts`

### Browser QA & Blind Review
- Verified `/watch` live against local FastAPI backend across `1440x900`, `1280x800`, and `390x844` viewports with 0 console errors and 0 horizontal overflow across auth gate, empty workspace, sample scenarios, Add Plot relay with live satellite thumbnails, Upload modal, Plot Detail + Enlarge 2020 vs Today comparison, Volume Checks + RRISL gauge + yearly ledger, Export & Sign-off blockers/lock + TRACES/Dossier downloads + Forest Dept/RDD summary, Assistant drawer, Delete draft, Reset workspace, and Sign out.
- Blind Review Round 1 returned 1 backend `must_fix` (empty-group sign-off validation) and frontend/backend `should_fix` items; after fixes and re-running the Done Gate, Blind Review Round 2 returned `PASS` (`0 must_fix`) from both Code & FRD and Security & Privacy reviewers.
