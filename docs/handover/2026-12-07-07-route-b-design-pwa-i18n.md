# Handover: 2026-12-07 - Issue #7 (`feat/7-route-b-design-pwa-i18n`)

## Done
- **Design System & Shared UI Primitives (`frontend/src/app/tokens.css`, `globals.css`, `layout.tsx`, `components/ui/*`, `components/layout/*`):**
  - Kept locked daylight-only `tokens.css` (`--color-*: initial`) and updated `globals.css` with Sinhala (`Noto Sans Sinhala`), Tamil (`Noto Sans Tamil`), and `JetBrains Mono` bindings, `tabular-nums`, and `prefers-reduced-motion` safeguards.
  - Built reusable `Modal.tsx`, `BottomSheet.tsx`, `StatusBadge.tsx`, `AppHeader.tsx`, `HomeInfoTrigger.tsx`, and the unified `HowItWorksModal.tsx` covering `EUDR_SL_RUBBER_2026`, Sri Lanka PDPA (Act No. 9 of 2022) RAM-only photo & PII rules, external processors, and Phase 2/3 roadmap packs.
- **Installable Mobile PWA (`F-02`):**
  - Added `frontend/src/app/manifest.ts` (`/manifest.webmanifest` with `display: "standalone"`, `start_url: "/check"`, `#F7F8F6` / `#14532D`), generated `192x192` & `512x512` regular/maskable PNG icons plus `180x180` `apple-touch-icon.png` under `frontend/public/`, added offline app-shell Service Worker `frontend/public/sw.js`, and added `PwaSupport.tsx` (SW registration, subtle Android `beforeinstallprompt` install button, and quiet dismissible iOS Safari install tip).
- **Trilingual i18n & `/check` Polish (`F-18`, `F-01`):**
  - Created `frontend/src/lib/i18n.ts` (`interpolate`, `localStorage` persistence alongside `?lang=en|si|ta`) and expanded `frontend/messages/{en,si,ta}.json` to 77 matching keys with zero long dashes, zero emoji, and zero hardcoded brand/assistant names.
  - Wired `PlotCheckClient.tsx`, `DeedUploadCard.tsx`, and `VerdictResultPanel.tsx` to `messages`, added the top quick-start bar (`Snap deed or permit` + `Map & paper help` mobile `BottomSheet`), and preserved all live `/api/v1/plot/*` integrations.
- **Route B `/` and `/watch` Shells:**
  - Polished `frontend/src/app/page.tsx` with clean daylight welcome hierarchy, two path cards, and `How it works & accuracy` trigger.
  - Built `frontend/src/lib/sampleWatchData.ts`, dynamic `WatchForestMap.tsx` (`ssr: false`, Esri World Imagery + WDPA overlay + permanent attribution), `PlotInspectionModal.tsx`, `AssistantInspectorRail.tsx` (docked desktop rail / mobile `BottomSheet` enforcing the 3 hard-blocked safety boundaries with zero floating corner bubble), and `SupplyWatchClient.tsx` (Sign In preview modal, First-Login Empty State + 3 labeled `Sample data` batches, 3 measured headline metrics, Watchdog Sweep `wa.me` + anonymized JSON export, `Volume checks` RRISL 3-zone yield + ledger + `Clear draft & demo records` modal, and `Export for EU (TRACES)` human sign-off gate).
- **Route B Visual Baselines:**
  - Saved 7 verified screenshots into `docs/design-reference/` (`welcome-desktop-1440.png`, `welcome-mobile-390.png`, `check-mobile-390.png`, `check-desktop-1440.png`, `watch-empty-desktop-1440.png`, `watch-desktop-1440.png`, `watch-mobile-390.png`) and documented baseline & Route B preview status in `docs/design-deviations.md`.

## Checks Run
- `.\.venv\Scripts\ruff.exe check backend scripts`: passed (`All checks passed!`, exit 0).
- `AUTH_MODE=test .\.venv\Scripts\pytest.exe backend/tests -v`: **72/72 passed** (exit 0).
- `pnpm --dir frontend lint`, `pnpm --dir frontend typecheck`, `pnpm --dir frontend build` (re-run after final `PlotInspectionModal` `key` fix): all passed (`No ESLint warnings or errors`, `tsc --noEmit` exit 0, 7/7 static pages generated including `/manifest.webmanifest`).
- Hygiene (re-run after final edit): `git ls-files backend/data` returned only `backend/data/README.md`; tracked-file scan returned `HYGIENE_OK` (zero forbidden terms, zero long dashes, zero emoji, zero hardcoded brand/assistant names outside `brand.ts`).
- Browser QA (`http://localhost:3002`, `1440x900` and `390x844`):
  - `/manifest.webmanifest`, `/sw.js`, `/icons/icon-192.png`, `/icons/icon-512.png`, and `/apple-touch-icon.png` all returned HTTP `200`.
  - Zero uncaught console errors and zero horizontal overflow across `/`, `/check?lang=en`, `/check?lang=si`, and `/watch` (empty & loaded) at both viewports.
  - Verified `?lang=si` & `?lang=ta`, `>=48px` tap targets, sticky mobile CTA, `BottomSheet` field guide, permanent Esri/WDPA/HDX map attribution, `/watch` empty state -> `Near a rainforest` sample -> `PlotInspectionModal` -> docked inspector rail -> `Volume checks` -> `Clear draft & demo records` modal -> `Export for EU (TRACES)` sign-off lock.

## Review Outcome
- Parallel blind review (`review_gate.py`, Round 1): **PASS** (`0 must_fix` across Code & FRD and Security & Privacy reviewers).
- `should_fix` #1 applied: added `key={selectedPlot?.id ?? "none"}` on `<PlotInspectionModal>` in `SupplyWatchClient.tsx` so per-plot `traceOpen` and `photoNote` state resets cleanly between plots, followed by a clean re-run of `pnpm lint`, `pnpm typecheck`, `pnpm build`, and hygiene checks.
- `should_fix` #2 queued for Issue `#8`: move the remaining secondary English helper captions in `PlotCheckClient.tsx` (GPS captured notice) and `VerdictResultPanel.tsx` (secondary sub-captions) into `frontend/messages/{en,si,ta}.json` alongside Tab 1 offline queue / Fix Card strings.

## Auto-Decided, Pending Review
- **Approved (1A — Issue #7):** Saved 7 Route B baseline screenshots in `docs/design-reference/` and approved as working baselines in `docs/design-deviations.md` (with full UI polish/makeover scheduled after Issue `#12`).
- **Approved (2A — Issue #7):** Built `/watch` with a Sign In / Create Account preview modal and explicitly labeled `Sample data` batches (`Clean batch`, `Near a rainforest`, `Replanted plots`) pending live Firebase JWT auth (Issue `#9`) and live Firestore/GEE batch execution (Issue `#10`).

## Proposed Spec / FRD Changes
- None.

## Exact Next Step
- Start **Issue #8 (`feat/8-tab1-offline-fix-cards`)** — `IndexedDB` offline draft queue with `<canvas>` JPEG compression, retry-safe sync + Blob auto-purge, 24-hr TTL, 1-tap `Delete saved plots from this phone`, complete secondary i18n captions, Fix Cards, and Land Report export per `docs/MILESTONES.md` (Day 2, Tue 8 Dec, 23:00).
