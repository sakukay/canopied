# Handover: Issue #72 - Multi-Paper Intake, Forest Watch Add-Plot Parity, and CSV Polygon Import

- **Date:** 2027-01-01
- **Issue:** #72 (`feat(intake): multi-paper deed/permit upload, Forest Watch Add-Plot parity, and CSV polygon import`)
- **Branch:** `feat/72-multi-paper-intake-and-csv-polygons` (branched off `develop` at `9a44990`)
- **PR Target:** `develop` (do not merge to `main` or deploy from this branch)

## Summary of Changes

### 1. Shared Multi-Paper Intake Merge & Deterministic A-R-P Helper (`frontend/src/lib/intakeMerge.ts`)
- Added `MAX_MULTI_PAPER_FILES = 4`, exact Sri Lankan survey conversion constants (`SL_ACRE_TO_HA = 0.40468564224`, `SL_ROOD_TO_HA = 0.10117141056`, `SL_PERCH_TO_HA = 0.002529285264`), `convertArpToHa`, `formatArpCompact`, `hasNonEmptyFieldValue`, `RDD_PERMIT_REGEX`, `normalizeRddPermitCode`, `isValidRddPermitCode`, and `mergeDocumentIntakeResults`.
- Preserves already-populated high-confidence fields when subsequent papers omit them, upgrades legality tier to `1` deterministically when deed details and a valid 7-part RDD permit code are present across papers, merges `cross_check_status` with precedence `discrepancy > fallback_used > matched`, and resolves low-confidence fields on high-confidence subsequent reads while preserving discrepancy flags and refusing to clear `permit_number`/`permit_code` flags on invalid permit strings.

### 2. Plot Check Step 2 (`DeedUploadCard.tsx`, `PlotCheckClient.tsx`, `check.css`, `messages/{en,si,ta}.json`)
- Kept the dashed upload control permanently interactive (never transformed into a static green confirmation box): shows `"Snap or upload your deed or permit"` before the first read and `"Add another paper (deed or permit)"` after 1+ papers are read.
- Rendered the read confirmation (`1 paper read, photo deleted from RAM` / `{count} papers read, photos deleted from RAM`, masked NIC/phone, low-confidence list, and cross-check status) in a separate summary card underneath.
- Enabled `multiple` selection (up to 4 files per selection) while keeping camera capture working seamlessly; added sequential processing with `AbortController` + generation counter cancellation on `reset()`, and an offline multi-file notice when queuing the first photo.
- Updated `PlotCheckClient.tsx` with `latestPaperStateRef`, `discrepancyFields` persistence across intake sources, and `updatePaperField` on manual Step 2 inputs so sequential multi-file reads avoid stale closures and never overwrite manual user edits.
- Added all 6 new UI strings cleanly across `en.json`, `si.json`, and `ta.json` with zero long dashes, emoji, or hardcoded brand/assistant names.

### 3. Forest Watch `Add a plot` Parity & Floating Pill Overlap Fix
- Updated `frontend/src/lib/watchAddPlot.ts` with `replantingYear`, `parseValidReplantingYear`, `applyArpInputsToAddPlotDraft`, `applyDocumentIntakeToAddPlotDraft`, and re-exported permit helpers from `./intakeMerge`.
- Updated `frontend/src/components/watch/AddPlotPanel.tsx` to embed the compact `DeedUploadCard` (`compact`, `hidePrivacyNote`), add collapsible `Acres / Roods / Perches (A-R-P)` inputs deterministically converting to hectares, add optional `Replanting year` input (1950-2100), and fix the Tier 2 option label from `"Permit only"` to `"Deed or permit only"`.
- Updated `frontend/src/components/watch/ForestWatchClient.tsx` to unmount the floating `.cmdbar` and `.stepper` while `leftMode === "add"` (preventing overlap with `Save and finish` / `Save and add another`), pass `isOffline` to `AddPlotPanel`, and populate `replantingYear` and `deedArp` in offline preview records.
- Added `replanting_year` passthrough (`1950..2100`) in `frontend/src/lib/batchUpload.ts` (`SinglePlotRelayInput` / `buildSinglePlotFeature`), `backend/app/domain/batch.py` (`parse_feature_collection_plots`), and `backend/app/services/batch_audit_service.py` (`_build_plot_record` falling back to `permit.year`, `_build_error_plot_record`).

### 4. Multi-Coordinate / Polygon CSV Import (`backend/app/domain/upload_parser.py`, `frontend/src/lib/batchUpload.ts`, `UploadPlotsModal.tsx`)
- Added Mode A inline polygon column parsing (`polygon`, `coordinates`, `coords`, `wkt`, `geometry`, `boundary`) for WKT `POLYGON((...))`, GeoJSON/JSON coordinate rings (auto-normalizing Sri Lankan `[lat, lon]` rings to GeoJSON `[lon, lat]`), and Excel-friendly semicolon `lat,lon` pairs.
- Added Mode B multi-row grouped vertices sharing exact non-empty `plot_ref`/`plot_id`, ordered by `vertex_order`/`point_order`/`seq`/`order` when present, merging metadata across rows, and enforcing `MAX_BATCH_PLOTS = 50` on the resulting plot count (`MAX_RAW_CSV_ROWS = 2500`).
- Made `lat`/`lon` columns optional when an inline polygon column is present; added `replanting_year` CSV column support.
- Added `parseCsvRows` in `batchUpload.ts` with UTF-8 BOM stripping and quote-aware multiline cell support; redacted PII in `upload_parser.py` malformed polygon rejection messages and guarded both backend `_safe_float` helpers with `math.isfinite`.
- Updated `SAMPLE_CSV_COLUMNS` with trailing optional `polygon` column (preserving `buildSamplePlotsCsv()` 2-row format and prefix) and updated the `UploadPlotsModal.tsx` column hint.

## Verification Results (Done Gate)
- `ruff check backend`: `All checks passed!` (exit 0)
- `AUTH_MODE=test pytest backend/tests`: `157 passed in 308.72s` (exit 0, including 6/6 in `backend/tests/test_csv_polygon_and_replanting.py`)
- `pnpm --dir frontend lint`: `No ESLint warnings or errors` (exit 0)
- `pnpm --dir frontend typecheck`: exit 0
- `pnpm --dir frontend test`: `68 passed, 0 failed` (exit 0, including `scripts/test-intake-and-csv-polygons.mjs` and updated `scripts/test-watch-add-plot.mjs`)
- `pnpm --dir frontend build`: exit 0 (14/14 static pages compiled)
- `git ls-files backend/data`: `backend/data/README.md` only
- Hygiene check: zero `U+2013`/`U+2014` long dashes, zero emoji, zero hardcoded brand/assistant names outside `brand.ts`/`config.py`.
- Protected files (`AGENTS.md`, `docs/FRD.md`, `docs/product-decisions.md`): untouched.

## Visual QA Summary
- `/check` Step 2 verified via headless Chrome CDP at `1440x900` and `390x844`: `HAS_MULTIPLE_FILE_INPUT=true`, `snapHasReadClass=false`, separate `"2 papers read, photos deleted from RAM"` summary card with masked NIC and cross-check badge, `tier1Checked="true"`, `ownerVal="K. Perera"`, `permitVal="2021/1/RP/04/S/KL/0088"`, `MOBILE_OVERFLOW_PX=0`, `CONSOLE_ERRORS=[]`.
- `/watch` renders the local Firebase sign-in gate without live credentials, so `.cmdbar`/`.stepper` unmounting when `leftMode === "add"` was verified in code and unit tests.

## Review Notes & Follow-ups
- Blind Review Round 1: `FAIL` (3 `must_fix`, 5 `should_fix`) - all fixed cleanly.
- Blind Review Round 2: `PASS` (`must_fix: []`).
- Non-blocking `should_fix` follow-ups noted during Round 2 (auto-decided, pending review):
  1. Localize the offline multi-file notice in `DeedUploadCard.tsx` via `messages/{en,si,ta}.json`.
  2. Avoid re-adding `low_confidence_fields` entries from earlier papers when a user manually edited that field before uploading another paper in `PlotCheckClient.tsx`.
  3. Tighten `parseOptionalFloat`/`parseOptionalReplantingYear` in `batchUpload.ts` to reject trailing non-numeric characters (e.g. `"2021abc"`).
  4. Add an unmount cleanup `useEffect` in `DeedUploadCard.tsx` to abort in-flight `intakeDocument` requests.
