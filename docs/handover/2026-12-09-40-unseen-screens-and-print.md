# Slice Handover: Issue #40 - UI Redesign Slice 5 (Unseen Screens, Essential Storage Banner, 6 PDF Layouts, Full EN/SI/TA Locales & Dead-Code Cleanup)

- **Date:** 2026-12-09
- **Issue:** `#40`
- **Branch:** `feat/40-unseen-screens-and-print`
- **Milestone / Schedule Status:** On track ahead of `Thu 10 Dec 2026, 12:00 PM` Feature Freeze

## 1. Summary of Changes

1. **Design Update 2 All-Size Fixes:**
   - Updated `frontend/src/components/kit/PopoverMenu.tsx` to port the prototype `C.menu` `12px` viewport edge-clamping (`getBoundingClientRect()`, `requestAnimationFrame` reposition, `maxWidth: vw - 24px`, `maxHeight: vh - 24px`, and scroll/resize listeners). Verified at `390x844` and `1440x900` with all edges `>= 12px` inside the viewport.
   - Updated Forest Watch Step 1 copy in `frontend/src/components/site/HowItWorksPageClient.tsx` (`"Upload or add plots"` / `"Add a GeoJSON or CSV file, add plots one by one, or try a sample group."`) and appended Row 20 to `docs/TEXT-CHANGES.md` Section A and Section B.

2. **Issue #38 Polish Items Carried Over:**
   - Added `.watch-page .lockmsg.on` styling in `frontend/src/styles/watch.css` and wired `frontend/src/components/watch/ExportSignOffView.tsx` to display `.lockmsg.on` whenever `lockMessage` is present (including volume mismatches and missing customs fields), while keeping `.zone.locked` restricted to missing plots, empty exports, or volume blockers so customs fields stay editable.
   - Added `if (!mountedRef.current) return;` guards across `loadBatchById` async boundaries and poll callbacks in `frontend/src/components/watch/ForestWatchClient.tsx`.
   - Tracked `isOffline` in `UploadPlotsModal.tsx` and `ForestWatchClient.tsx`, forcing upload `target` to `"new"` when offline.
   - Added `"MultiPolygon"` draft preview rendering in `frontend/src/components/watch/WatchForestMap.tsx`.

3. **Unseen Screens, Essential Storage Banner & Error/Status States:**
   - Added `frontend/src/components/kit/StatusBanner.tsx` (exported in `frontend/src/components/kit/index.ts`) and mounted `frontend/src/components/site/StorageNoticeBanner.tsx` globally in `frontend/src/app/layout.tsx` using non-PII `localStorage` flag `cnp.storage-notice-ack`.
   - Built `frontend/src/app/not-found.tsx` (`NotFoundClient.tsx`), `frontend/src/app/error.tsx`, and `frontend/src/app/loading.tsx`.
   - Added `sendPasswordReset` in `frontend/src/lib/firebaseAuth.ts` and inline `"Forgot password?"` recovery in `frontend/src/components/watch/WatchAuthGate.tsx`.
   - Restyled `frontend/src/components/ui/CameraCaptureModal.tsx` and `frontend/src/components/pwa/PwaSupport.tsx` using prototype tokens and `@phosphor-icons/react` (zero `capture=`, zero `lucide-react`).
   - Added offline, HTTP `429` rate-limit notices, `PROCESSING` progress state, `FAILED` retry banner, and empty states across `PlotCheckClient.tsx`, `ForestWatchClient.tsx`, `OfflineDraftQueueCard.tsx`, and `AssistantPanel.tsx`.

4. **All 6 Formatted Printable PDF Layouts (`frontend/src/lib/landReport.ts`):**
   - Upgraded `baseDocumentShell` with self-hosted `Geist` / `Noto Sans` font faces, `#123524` header band, `#C9F24B` accent rule, and `@page { size: A4; margin: 14mm; }`.
   - Added Layout #3 (`buildPrintableRc123ChecklistHtml`) wired into `VerdictResultPanel.tsx` and Layout #6 (`buildPrintableSignedBatchAuditReportHtml`) wired into `ExportSignOffView.tsx` and `ForestWatchClient.tsx` via `"Print / Save Audit Report (PDF)"`, replacing all bare `window.print()` calls.
   - Derived downloaded sample CSV prefixes from `BRAND.appName` in `UploadPlotsModal.tsx` and `ForestWatchClient.tsx`, and guarded `input.signedAt` in `landReport.ts` against invalid date strings.

5. **Full EN/SI/TA Locale Migration (`frontend/messages/{en,si,ta}.json`):**
   - Expanded `en.json`, `si.json`, and `ta.json` to 18 namespaces and 559 keys with 100% recursive parity, clean UTF-8 copy, zero hardcoded `"Canopied"` / `"Atlas"` literals (using `{app}` / `{assistant}` tokens), zero long dashes, and zero emoji.
   - Wired `useLanguage()` across public website pages (`SiteHeader`, `SiteFooter`, `HomePageClient`, `HowItWorksPageClient`, `AccuracyPageClient`, `ContactPageClient`, extracted `PrivacyPageClient`), global shell (`AppRail`, `AssistantPanel`, `StorageNoticeBanner`, `NotFoundClient`), auth/camera/PWA (`WatchAuthGate`, `CameraCaptureModal`, `PwaSupport`), `/check` (`PlotCheckClient`, `VerdictResultPanel`, `OfflineDraftQueueCard`, `CheckingScanOverlay`, `DeedUploadCard`), and `/watch` (`ForestWatchClient`, `ExportSignOffView`, `VolumeChecksView`, `PlotDetailPanel`, `WatchMiniMap`).

6. **Final Dead-Code & Legacy Cleanup Audit:**
   - Removed `lucide-react` and `@geoman-io/leaflet-geoman-free` from `frontend/package.json` and `frontend/pnpm-lock.yaml`.
   - Deleted 8 temporary/legacy files: `frontend/src/app/shell-preview/page.tsx`, `frontend/src/components/shell/ShellPreviewClient.tsx`, `frontend/src/components/ui/AtlasComposer.tsx`, `frontend/src/components/ui/AtlasMessageThread.tsx`, `frontend/src/components/ui/BottomSheet.tsx`, `frontend/src/components/ui/MediaCaptureButtons.tsx`, `frontend/src/components/ui/Modal.tsx`, `frontend/src/components/ui/StatusBadge.tsx`.
   - Removed unused `.atlas-thinking-ring` and `.atlas-turn-enter` CSS classes/keyframes from `frontend/src/app/globals.css`.
   - Confirmed zero orphan files under `frontend/src/components/` and `frontend/src/lib/`, zero `"Supply Watch"` copy, and added regression suite `frontend/scripts/test-slice5-unseen-and-print.mjs`.

## 2. Native-Speaker Review Queue (SI / TA Translations)

All Sinhala (`si.json`) and Tamil (`ta.json`) translations across the 18 namespaces (559 keys) have been drafted and need native-speaker review before public launch:
- **Newly added UI & marketing namespaces:** `common`, `storageBanner`, `errors`, `site`, `home`, `howItWorks`, `accuracy`, `contact`, `privacy`, `signin`, `rail`, `watch`
- **Extended existing namespaces:** `nav`, `pwa`, `check`, `result`, `atlas`, `camera`

## 3. Exact Done Gate & Browser Visual QA Results

- `.venv\Scripts\ruff.exe check backend` -> `All checks passed!` (exit `0`)
- `$env:AUTH_MODE="test"; .venv\Scripts\pytest.exe backend/tests -q` -> `105 passed` (exit `0`)
- `git ls-files backend/data` -> `backend/data/README.md` only
- `pnpm --dir frontend lint` -> `No ESLint warnings or errors` (exit `0`)
- `pnpm --dir frontend typecheck` -> exit `0`
- `pnpm --dir frontend test` -> `37` passed, `0` failed (8 test scripts, exit `0`)
- `pnpm --dir frontend build` -> `12/12` static routes built cleanly (exit `0`)
- Browser Visual QA (`http://localhost:3010`, headless Chrome at `1440x900`, `1280x800`, and `390x844`): `0` horizontal overflow and `0` JS runtime errors across inspected routes, SI/TA views, modal states, and PDF HTML previews.

## 4. Browser QA Screenshots

![Home Storage Banner Desktop](screenshots/40/home-storage-banner-1440.png)

![Home Storage Banner Mobile](screenshots/40/home-storage-banner-390.png)

![Popover Menu Clamped Mobile](screenshots/40/menu-clamped-390.png)

![Not Found Desktop](screenshots/40/not-found-1440.png)

![Not Found Mobile](screenshots/40/not-found-390.png)

![Home Sinhala Desktop](screenshots/40/home-si-1440.png)

![Home Tamil Mobile](screenshots/40/home-ta-390.png)

![How It Works Sinhala Desktop](screenshots/40/how-it-works-si-1440.png)

![How It Works Tamil Desktop](screenshots/40/how-it-works-ta-1440.png)

![Sign In Forgot Password](screenshots/40/signin-forgot-password-1280.png)

![Plot Check Sinhala Desktop](screenshots/40/check-si-1440.png)

![Plot Check Saved Empty Sinhala](screenshots/40/check-saved-empty-si-1440.png)

![Camera Modal Desktop](screenshots/40/camera-modal-1440.png)

![Printable PDF Audit Report](screenshots/40/pdf-audit-report-1440.png)

![Printable PDF Form RC123 Checklist](screenshots/40/pdf-rc123-1440.png)

## 5. Blind Review Outcome

- Parallel read-only blind review (`Code & FRD Reviewer` + `Security & Privacy Reviewer`) returned `overall_verdict: "PASS"` with `0` `must_fix` findings.
- Applied 2 `should_fix` cleanups after the review report and re-ran the full frontend Done Gate (`lint`, `typecheck`, `test`, `build`):
  1. Derived downloaded sample CSV prefixes from `BRAND.appName` in `UploadPlotsModal.tsx` and `ForestWatchClient.tsx`.
  2. Added an invalid-date guard around `input.signedAt` in `buildPrintableSignedBatchAuditReportHtml` (`frontend/src/lib/landReport.ts`).
- Left `handleInspectPhoto` (`ForestWatchClient.tsx`) returning `null` for unsynced offline sample batches (noted below for review).

## 6. Auto-Decided Items (Pending Review)

- **`home.heroTitle` locale key ("Auto-decided, pending review"):** Added `home.heroTitle` in `en.json`, `si.json`, and `ta.json` and rendered `lang === "en" ? BRAND.tagline : h.heroTitle` in `HomePageClient.tsx` so English keeps `BRAND.tagline` verbatim while Sinhala and Tamil display translated hero titles.
- **`StorageNoticeBanner` localStorage key ("Auto-decided, pending review"):** Stored non-PII acknowledgment in `cnp.storage-notice-ack` via an essential-storage notice banner rather than blocking first visit with a modal dialog.
- **`PrivacyPageClient` split ("Auto-decided, pending review"):** Extracted `frontend/src/components/site/PrivacyPageClient.tsx` as a client component so `frontend/src/app/privacy/page.tsx` preserves server-side `metadata` + `openGraph` while translating the privacy page cleanly via `useLanguage()`.
- **Offline sample photo inspection ("Auto-decided, pending review"):** Preserved `handleInspectPhoto` returning `null` when `!batch.isBackendSynced` so unsynced sample batches do not fabricate AI inspection results without the server endpoint.

## 7. Proposed Spec / FRD Changes

- None.

## 8. Exact Next Step

- Execute `next-slice` for GitHub Issue `#41` (UI Redesign Slice 6: Design Update 2 100% phone visual match, tablet responsive layout, and PWA installation polish), followed by `#35` (Assistant conversational intelligence backend fix).
