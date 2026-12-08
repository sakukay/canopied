# Handover: 2026-12-08 - Issue #8 (`feat/8-tab1-offline-fix-cards`)

## Done
- **Read-Only Village / GN Division Centroid Search (`backend/app/domain/gis_index.py`, `backend/app/api/v1/plot.py`, `backend/tests/test_geometry_and_gis.py`, `frontend/src/lib/api.ts`, `frontend/src/lib/geo.ts`):**
  - Added `GISIndex.search_gn_divisions` (prefix/substring ranking across English, Sinhala, and Tamil GN names plus district filtering) and open read-only endpoint `GET /api/v1/plot/gn-search`.
  - Added `searchGnDivisions` client in `frontend/src/lib/api.ts` and `OFFLINE_VILLAGE_CENTROIDS` + `searchOfflineVillages` in `frontend/src/lib/geo.ts` so GPS-denied village search centers the map on the selected GN centroid without ever inventing exact plot coordinates.
- **Client `<canvas>` Compression & `IndexedDB` Offline Draft Queue (`frontend/src/lib/imageCompress.ts`, `frontend/src/lib/offlineQueue.ts`, `frontend/src/components/check/DeedUploadCard.tsx`, `frontend/src/components/check/OfflineDraftQueueCard.tsx`):**
  - Added `compressPhotoForOffline` scaling images to `<= 1600px` and iterating JPEG quality/scale down so saved photos stay `<= 250 KB` (rejecting PDFs `> 250 KB` offline with a calm message).
  - Implemented `plot_check_offline_db` / `offline_drafts` in `IndexedDB` with 24-hour TTL pruning (`OFFLINE_DRAFT_TTL_MS`), retry-safe `syncOfflineDrafts` updating records in place (`retry_count`, zero duplicates), immediate post-sync Blob purge (`deed_blob_compressed = null`), and 1-tap `clearAllOfflineDrafts()` (`Delete saved plots from this phone`).
- **Watermarked Land Reports, Trilingual Fix Cards & Form `RC123` (`frontend/src/lib/landReport.ts`, `frontend/src/components/check/VerdictResultPanel.tsx`, `frontend/src/components/check/PlotCheckClient.tsx`, `frontend/src/components/check/PlotMap.tsx`):**
  - Added watermarked `.geojson` Land Report download (`buildLandReportGeoJson` stamped with `"Pre-check only. Your buyer completes the EU export check."` and RRISL annual capacity) plus printable/HTML summaries (`buildPrintableLandReportHtml`, `buildPrintableFixCardHtml`, `printHtmlDocument` with `escapeHtml` sanitization).
  - Added `What to fix: download or share on WhatsApp` actions and Form `RC123` WhatsApp/print/download actions on Tier 3 results, plus a 1-tap `Draw land corners` trigger on `PlotMap`.
- **Trilingual `EN/SI/TA` Completion & Design Deviations (`frontend/messages/{en,si,ta}.json`, `docs/design-deviations.md`):**
  - Expanded `frontend/messages/{en,si,ta}.json` to 163 matching keys (moving remaining secondary `/check` English captions from Issue #7 `should_fix` #2 into all three dictionaries) and logged `/check` additions in `docs/design-deviations.md`.

## Checks Run
- `.\.venv\Scripts\ruff.exe check backend scripts`: passed (`All checks passed!`, exit 0).
- `AUTH_MODE=test .\.venv\Scripts\pytest.exe backend/tests -q`: **78/78 passed** in 18.07s (exit 0, includes `test_gn_search_index_and_endpoint`).
- `pnpm --dir frontend lint`, `pnpm --dir frontend typecheck`, `pnpm --dir frontend build`: all passed (`No ESLint warnings or errors`, `tsc --noEmit` exit 0, 7/7 static pages built).
- Hygiene: `git ls-files backend/data` returned only `backend/data/README.md`; `HYGIENE_OK 163` (zero long dashes, zero emoji, zero hardcoded brand/assistant names outside `brand.ts`).
- Browser QA (`http://localhost:3003/check` + FastAPI `127.0.0.1:8000` at `390x844` and `1440x900`, both daemons stopped after verification):
  - `/manifest.webmanifest` HTTP 200; EN, `?lang=si`, and `?lang=ta` rendered with 0 uncaught console errors and 0 horizontal overflow (`375.2px <= 390px`, `1424.8px <= 1440px`); permanent Esri/Maxar/OSM/JRC/WDPA/HDX attribution visible; all primary action buttons `>= 48px`.
  - Live `Dodangoda` GN search (`/api/v1/plot/gn-search` HTTP 200) and `.geojson` upload (`1.25 ha`) passed.
  - Offline compression & retry cycle: `1.44 MB` synthetic PNG compressed on `<canvas>` to `231 KB` (`<= 250 KB`); saved 2 drafts (`Waiting to sync`, `Expires in 24h`); Attempt 1 with backend stopped failed calmly (`Retry needed (attempt 1)`, `231 KB` blobs preserved, 0 duplicates); Attempt 2 with backend up synced cleanly (`Checked 2 of 2 saved plot(s).`, `Synced: GREEN`, `Photo purged after sync`, 0 duplicates); 1-tap `Delete saved plots from this phone` emptied queue (`No saved offline plots on this phone.`).
  - Tier 3 plot check (`CASE_8_PAPERWORK_OR_BOUNDARY_REVIEW`) rendered watermark, RRISL `1,500 kg / 2,500 kg` capacity, Fix Card + Form `RC123` WhatsApp/print/HTML actions, and downloaded valid `.geojson` Land Report.

## Review Outcome
- Parallel blind review (`review_gate.py`, Round 1): **PASS** (`0 must_fix` across Code & FRD and Security & Privacy reviewers).
- Non-blocking `should_fix` notes queued for follow-up polish:
  - Dedicated `buildPrintableRc123Html` / `*-rc123.html` filename including `prefilled_fields` in `landReport.ts` / `VerdictResultPanel.tsx`.
  - Gate `intake_completed: !intake.degraded` in `offlineQueue.ts` and show the compressed offline photo notice when online intake returns `degraded: true` in `DeedUploadCard.tsx`.
  - Unfiltered GN search fallback retry when `district` filter yields 0 hits in `PlotCheckClient.tsx`, precomputed lowercase search fields in `GISIndex`, and moving the last few error-fallback strings to `messages/{en,si,ta}.json`.

## Auto-Decided, Pending Review
- **Approved (1A - Issue #8):** Added open read-only `GET /api/v1/plot/gn-search` (with an offline 12-hub fallback list in `geo.ts`) so GPS-denied farmers can search any of the 14,043 HDX GN divisions and center the map without inventing plot coordinates. Include under per-IP rate limiting alongside `/plot/nearby-reserves` in Issue `#9`.
- **Approved (2A - Issue #8):** Placed `Save for later (works without internet)` inside Step 3 on desktop/mobile and switched the mobile sticky bottom CTA to `Save for later` whenever `isOffline` is true so `390x844` keeps a single uncluttered `48px` sticky bottom button.

## Proposed Spec / FRD Changes
- None.

## Exact Next Step
- Start **Issue #9 (`feat/9-firebase-auth-tenant-security`)**: Firebase Auth JWT enforcement on `/api/v1/workspace/*` and `/watch` login/register flow, Firestore Security Rules cross-tenant deny verification, distributed Firestore rate limits, and `DAILY_GEMINI_CAP` enforcement per `docs/MILESTONES.md` (Day 3, Wed 9 Dec).
