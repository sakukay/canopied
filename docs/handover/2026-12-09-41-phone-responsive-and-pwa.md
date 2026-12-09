# Slice Handover: Issue #41 - UI Redesign Slice 6 (Design Update 2 Phone Match, Tablet Polish & PWA Readiness)

- **Date:** 2026-12-09
- **Issue:** `#41`
- **Branch:** `feat/41-phone-responsive-and-pwa`
- **Target:** `develop` (`Closes #41`)

## 1. Summary of Changes

### 1.1 Shared Bottom Sheet Engine & Shell Phone Parity
- Added `frontend/src/components/kit/useBottomSheet.ts` (and exported `useBottomSheet`, `BottomSheetHandle`, and sheet types in `frontend/src/components/kit/index.ts`), porting the Update 2 `C.sheet` controller:
  - 3 snap heights (`peek`, `half`, `full`), pointer capture drag, `> 4` px drag threshold, swipe velocity snapping (`|v| > 0.5`), tap-to-step cycling, keyboard `Enter`/`Space` stepping, and `@media (max-width:760px)` cleanup on resize.
  - Optional `active?: boolean` flag so conditionally mounted sheets (such as `/watch` after authentication) initialize snap height immediately upon mount.
- Added `panelRef` and `topSlot` props to `frontend/src/components/kit/Panel.tsx` and `hideMobileTools` to `frontend/src/components/shell/AppRail.tsx`.
- Updated `frontend/src/styles/app.css` with `.sh-handle`, hidden touch scrollbars under `<= 760px`, `.at-hello { font-size: 24px }`, `.atlas .orb.md { --s: 56px }`, and `font-size: 16px` on `.composer textarea` at `<= 760px` to prevent iOS auto-zoom.

### 1.2 Plot Check (`/check`) Phone Shell & Update 2 CSS
- Updated `frontend/src/components/check/PlotCheckClient.tsx`:
  - Replaced legacy phone top-left floating controls with the 56px slim dark glass `.mbar` header (`LogoMark`, title, assistant launcher button, and `☰` `PopoverMenu` starting with `Home` and including the Language submenu).
  - Wired `useBottomSheet` onto `.wz` (writing `--sheet`, moving drawing tools into `.wz[data-snap=peek]`, restoring to `half` on draw finish/cancel, and expanding to `full` on Step 2 / checking scan / Step 3 report).
- Updated `frontend/src/styles/check.css` with the Update 2 phone rules, removed legacy `.topl` / `.tall` / `.draw-compact` styles, and hid `.mtools` and `.leaflet-bottom` when `.wz[data-snap=full]` or `.saved.on` is active so they never collide with `.mbar`.

### 1.3 Forest Watch (`/watch`) Phone Shell, Bottom Navigation & Responsive Polish
- Updated `frontend/src/components/watch/ForestWatchClient.tsx`:
  - Implemented the 56px slim dark glass `.batch-head` phone bar (`#mLogo`, `#bname`, `#gMore2`, `#mAdd`, `#mMenuH`), phone `☰` `PopoverMenu` starting with `Home`, and phone Add/Upload actions inside `#gMore2`.
  - Implemented the 4-tab `.mnav` fixed bottom navigation (`Map`, `Volume`, `Export` with red blocker badge `#mFlag`, and assistant drawer trigger).
  - Wired `useBottomSheet` (`active: isAuthenticated`) onto `.lp` with `--watch-sheet` tracking and `fitPlots()` map re-centering on snap changes; updated `frontend/src/components/watch/WatchForestMap.tsx` `getWatchPadding()` to measure live `.lp` height on phones.
- Updated `frontend/src/styles/watch.css` with the Update 2 phone overrides scoped under `.watch-page`, plus pre-hydration `.lp` height fallback (`46dvh`), `body.work .watch-page .lp` hiding, and `.leaflet-bottom.leaflet-right` placement above `--watch-sheet`.

### 1.4 Public Website Phone Parity, Locale Keys & PWA Readiness
- Updated `frontend/src/styles/site.css` (Update 2 phone CSS, `.door li > i, .door li > svg`, `.btns.one-row`, `.cta > div`, and deadline line heights) and `frontend/src/components/site/HomePageClient.tsx` (`btns one-row`).
- Fixed SSR reduced-motion opacity mismatch in `frontend/src/components/kit/MotionPrimitives.tsx` so `StaggerGroup`, `StaggerItem`, and `ScrollReveal` render at full opacity under `prefers-reduced-motion: reduce`.
- Added phone locale keys (`common.home`, `common.dragToResize`, `watch.addShortBtn`, `watch.navMapShort`, `watch.navVolumeShort`, `watch.navExportShort`) symmetrically across `frontend/messages/{en,si,ta}.json`.
- Updated `frontend/src/app/manifest.ts` (`id: "/"`), `frontend/public/sw.js` (`forest-check-shell-v3` precaching `/`, `/check`, `/watch`, manifest, all 5 icons, and all 10 `/fonts/*.woff2` assets), `frontend/scripts/test-next-config-and-sw.mjs`, and `backend/tests/test_gis_bootstrap.py`, and added `frontend/scripts/test-slice6-phone-and-pwa.mjs`.

## 2. Side-by-Side Prototype vs. App Visual QA

Verified in headless Chrome against the reference prototype (`http://localhost:8765`) and rebuilt production Next.js server (`http://localhost:3010`) with **0** horizontal overflow and `>= 16px` mobile form inputs across `360x740`, `375x667`, `390x844`, `430x932`, `768x1024`, `1280x800`, and `1440x900` (plus `si`/`ta` phone checks).

### Key Side-by-Side Captures

| Surface / State | Prototype | Rebuilt App |
| --- | --- | --- |
| Home (`360x740`) | ![Prototype Home 360](screenshots/41/proto-home-360.png) | ![App Home 360](screenshots/41/live-home-360.png) |
| Home (`375x667`) | ![Prototype Home 375](screenshots/41/proto-home-375.png) | ![App Home 375](screenshots/41/live-home-375.png) |
| Home (`390x844`) | ![Prototype Home 390](screenshots/41/proto-home-390.png) | ![App Home 390](screenshots/41/live-home-390.png) |
| Sign In (`390x844`) | ![Prototype Sign In 390](screenshots/41/proto-signin-390.png) | ![App Sign In 390](screenshots/41/live-signin-390.png) |
| How It Works (`360x740`) | ![Prototype How It Works 360](screenshots/41/proto-how-it-works-360.png) | ![App How It Works 360](screenshots/41/live-how-it-works-360.png) |
| Accuracy (`390x844`) | ![Prototype Accuracy 390](screenshots/41/proto-accuracy-390.png) | ![App Accuracy 390](screenshots/41/live-accuracy-390.png) |
| Privacy (`390x844`) | ![Prototype Privacy 390](screenshots/41/proto-privacy-390.png) | ![App Privacy 390](screenshots/41/live-privacy-390.png) |
| Plot Check Step 1 (`360x740`) | ![Prototype Check Step 1 360](screenshots/41/proto-check-step1-360.png) | ![App Check Step 1 360](screenshots/41/live-check-step1-360.png) |
| Plot Check Step 1 (`375x667`) | ![Prototype Check Step 1 375](screenshots/41/proto-check-step1-375.png) | ![App Check Step 1 375](screenshots/41/live-check-step1-375.png) |
| Plot Check Step 1 (`390x844`) | ![Prototype Check Step 1 390](screenshots/41/proto-check-step1-390.png) | ![App Check Step 1 390](screenshots/41/live-check-step1-390.png) |
| Plot Check Step 2 (`390x844`) | ![Prototype Check Step 2 390](screenshots/41/proto-check-step2-390.png) | ![App Check Step 2 390](screenshots/41/live-check-step2-390.png) |

Additional verified states:
- **Tablet & Desktop:** ![App Home 768](screenshots/41/live-home-768.png) | ![App Check 768](screenshots/41/live-check-768.png) | ![App Home 1440](screenshots/41/live-home-1440.png) | ![App Check 1440](screenshots/41/live-check-1440.png)
- **Sinhala / Tamil & Interactive Phone States:** ![Home Sinhala 360](screenshots/41/live-home-si-360.png) | ![Home Tamil 360](screenshots/41/live-home-ta-360.png) | ![Check Sheet Peek 390](screenshots/41/live-check-peek-390.png) | ![Check Phone Menu 390](screenshots/41/live-check-menu-390.png) | ![Check Offline Saved Plots 390](screenshots/41/live-check-saved-offline-390.png)
- **Prototype Forest Watch Reference (`360x740` / `390x844`):** ![Prototype Watch Map 360](screenshots/41/proto-watch-map-360.png) | ![Prototype Watch Map 390](screenshots/41/proto-watch-map-390.png) | ![Prototype Watch Volume 390](screenshots/41/proto-watch-volume-390.png) | ![Prototype Watch Export 390](screenshots/41/proto-watch-export-390.png)

> [!NOTE]
> Live authenticated `/watch` screenshots on `http://localhost:3010` could not be captured via the UI in this environment because Firebase Identity Toolkit rejected email account signup with HTTP `403 PERMISSION_DENIED` (`auth/permission-denied-on-the-service`). The `/watch` auth gate (`/signin` and `/watch`), Lighthouse `/watch` audit, Update 2 CSS parity assertions, and `useBottomSheet` active-mount logic were verified directly; end-to-end authenticated `/watch` UI captures depend on a signed-in tenant session in a permitted Firebase Auth environment.

## 3. PWA Readiness & Lighthouse Audit Results

- `/manifest.webmanifest`: HTTP `200` (`id: "/"`, `theme_color: "#123524"`, `background_color: "#ECEFEA"`, `display: "standalone"`, 192/512 standard and maskable icons).
- `/sw.js`: HTTP `200`, `navigator.serviceWorker.register('/sw.js')` active (`forest-check-shell-v3`).
- Offline Saved plots on `/check`: verified under Chrome DevTools offline network emulation (`Save for later` -> `Saved plots on this phone` showing `Expires in 24h`, `Not sent`, `Load into form`, and `Remove`).
- Headless Chrome Lighthouse (`http://localhost:3010`, final build):

| Route | Performance | Accessibility | Best Practices | SEO |
| --- | --- | --- | --- | --- |
| `/` | 79 | **100** | **100** | 100 |
| `/check` | 62 | **95** | **92** | 100 |
| `/watch` | 78 | **98** | **100** | 100 |

## 4. Exact Done Gate & Blind Review

- `.\.venv\Scripts\ruff.exe check backend` -> `All checks passed!` (exit `0`)
- `$env:AUTH_MODE="test"; .\.venv\Scripts\pytest.exe backend/tests -q` -> `105 passed in 58.84s` (exit `0`)
- `git ls-files backend/data` -> `backend/data/README.md` only
- `pnpm --dir frontend lint` -> `No ESLint warnings or errors` (exit `0`)
- `pnpm --dir frontend typecheck` -> `tsc --noEmit` passed (exit `0`)
- `pnpm --dir frontend test` -> `41` passed, `0` failed, `0` skipped across 9 test scripts (exit `0`)
- `pnpm --dir frontend build` -> `12/12` static pages generated cleanly (exit `0`)
- Copy/brand hygiene scan across all `85` files in `frontend/src` and `frontend/messages` -> `0` issues
- Blind Review (`review_gate.py`): **PASS** (`0 must_fix` from both Code & FRD Reviewer and Security & Privacy Reviewer).

## 5. Autonomous Decisions & Follow-ups

- **Auto-decided, pending review (`1A - Issue #41`):** Hid `.mtools` and `.leaflet-bottom` on `<= 760px` whenever `.wz[data-snap=full]` or `.saved.on` is open on `/check` so Leaflet controls never overlap the 56px `.mbar`.
- **Auto-decided, pending review (`2A - Issue #41`):** Kept `MotionPrimitives.tsx` rendering `motion.div` consistently under reduced motion so SSR styles never lock `opacity: 0.001` in headless/reduced-motion browsers.
- **Advisory follow-ups noted by Blind Review (non-blocking):**
  - Add `@media (max-width:760px)` defensive `.wz.min` / `.wz.wide` overrides in `frontend/src/styles/check.css` matching `watch.css` if a user resizes from desktop minimized/wide down to phone width.
  - Skip `fitPlots()` when `lpSheet` on `/watch` snaps to `full` (or clamp `paddingBottomRight[1]` in `WatchForestMap.tsx`) so Leaflet `fitBounds()` always has positive vertical padding.
