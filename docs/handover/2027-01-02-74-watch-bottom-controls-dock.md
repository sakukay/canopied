# Handover: Issue #74 - Forest Watch Plot Navigator and Assistant Bar Adaptive Docking

- **Date:** 2027-01-02
- **Issue:** #74 (`fix(ui): keep Forest Watch plot navigator and assistant bar visible with adaptive zero-overlap docking`)
- **Branch:** `fix/74-watch-bottom-controls-dock` (branched off up-to-date `develop`)
- **PR Target:** `develop` (do not merge to `main` or deploy from this branch)

## Summary of Changes

### 1. Removed `leftMode === "add"` Unmount Workaround and Added Adaptive Controls (`frontend/src/components/watch/ForestWatchClient.tsx`)
- Derived `lpState` (`"collapsed" | "open" | "wide"`), `currentPlotIndex`, `plotCounterAriaLabel`, `askAssistantLabel`, and `assistantTriggerLabel` (using `BRAND.assistantName` strictly, zero hardcoded assistant or brand strings).
- Exposed `data-lp-state`, `data-left-mode`, and `data-atlas-open` on `.watch-page`.
- Removed both `{leftMode !== "add" ? (...) : null}` unmount wrappers around `.stepper` and `.cmdbar` so both remain mounted and visible across all left-pane modes (`list`, `detail`, `add`) and sizes (preserving `body.work` focus hiding and mobile `<= 760px` rules).
- Unified `.watch-dock-controls` (`.stepper` and a single `.cmdbar` form containing `.cmdbar-trigger`, `.cmdbar-input`, and `.cmdbar-submit`) and `.mapctl` inside `.watch-bottom-dock`, ordering `.watch-dock-controls` before `.mapctl` in DOM so keyboard Tab order matches visual left-to-right order.
- Simplified the docked plot navigator counter to compact `< 1/N >` while keeping `<span className="sr-only" aria-live="polite" aria-atomic="true">{plotCounterAriaLabel}</span>` for screen-reader announcements, and disabled `<` / `>` when `activePlots.length === 0`.
- Added a `ResizeObserver`-backed `syncDockHeight` effect (`watchPageRef` and `watchDockRef`, cleaned up on unmount and cleared at `<= 760px`) publishing `--watch-dock-h` on `.watch-page` so right summary cards and map attribution automatically clear any wrapped dock height across languages and plot counts.

### 2. Right Assistant Drawer Width State (`frontend/src/components/shell/AssistantPanel.tsx`)
- Toggled `atlas-wide` alongside `atlas-open` on `document.body` (and cleaned up both on unmount) so docked bottom controls hide cleanly when the expanded assistant drawer narrows the map corridor.

### 3. Adaptive Zero-Overlap Docking CSS (`frontend/src/styles/watch.css`)
- Added `--watch-lp-clear` (tracking rail + left pane widths across breakpoints) and `--watch-dock-h` (live dock height with static CSS initial-paint fallbacks).
- Kept the spacious centered `< 1 of N plots >` + full `Ask <Assistant>` layout when `data-lp-state="collapsed"` on desktop (`> 1000px`, assistant closed).
- Docked `.watch-bottom-dock` cleanly to the bottom-right control strip alongside `.mapctl` when `data-lp-state` is `open` or `wide` (or when `body.atlas-open` is active), using `flex-wrap: wrap; justify-content: flex-end` so visual row order aligns with DOM/Tab order.
- Collapsed `.cmdbar` cleanly to a compact `[ Orb ] Ask <Assistant>` pill when `data-lp-state="open"` on wide desktop (`>= 1360px`, rail closed, assistant closed) and to a `44x44px` circular orb button when `data-lp-state="wide"`, `body.rail-wide`, `body.atlas-open`, or `<= 1359px` / `<= 1000px`.
- Tied `.rc` `max-height` (`calc(100dvh - 168px - var(--watch-dock-h, 44px))`) and `.leaflet-bottom.leaflet-right` (`bottom: calc(var(--watch-dock-h, 44px) + 24px)` plus corridor `max-width`) directly to live dock height and free map corridor width.
- Added `visibility: hidden; pointer-events: none` alongside `opacity: 0` on all hidden dock/drawer/overlay states (`body.work`, `body.atlas-open .rc`, `body.atlas-wide`, and narrow `atlas-open` corridors) so hidden controls leave the keyboard Tab order.
- Capped `.watch-layer-btn` width (`max-width: 196px` when collapsed, `max-width: 100%` when docked) with ellipsis on `> span:not(.wl-dot)` so longer Sinhala/Tamil labels never collide with centered `.cmdbar` or narrow corridors.
- Preserved existing mobile `<= 760px` rules (hiding `.watch-bottom-dock` and restoring `top: auto!important` on mobile attribution above the bottom sheet).

### 4. Frontend Tests (`frontend/scripts/test-watch-add-plot.mjs`, `frontend/scripts/test-forest-watch.mjs`)
- Replaced the obsolete `leftMode !== "add"` assertion in `test-watch-add-plot.mjs` with scoped `.watch-bottom-dock` checks confirming `.stepper` and `.cmdbar` remain mounted across all left-pane modes while preserving the unrelated `fetchNearbyReserves` guard.
- Added an Issue #74 test in `test-forest-watch.mjs` verifying state attributes, DOM/Tab order, `aria-live` counter, `ResizeObserver` / `--watch-dock-h` wiring, `atlas-wide` toggle, base-scope hiding of `.leaflet-bottom.leaflet-right` under `body.rail-wide.atlas-open` + wide left pane, and corridor `max-width` constraints.

## Verification Results (Done Gate)
- `pnpm --dir frontend lint`: `No ESLint warnings or errors` (exit 0)
- `pnpm --dir frontend typecheck`: exit 0
- `pnpm --dir frontend test`: `69 passed, 0 failed` (exit 0)
- `pnpm --dir frontend build`: exit 0 (`14/14` static pages compiled)
- `git ls-files backend/data`: `backend/data/README.md` only
- Hygiene scan (`frontend/src` and `frontend/messages`): `HYGIENE OK (93 files scanned, 0 hits)` for long dashes (`U+2013`/`U+2014`), emoji, and hardcoded brand/assistant names outside `brand.ts`.
- Backend files and protected docs (`AGENTS.md`, `docs/FRD.md`, `docs/product-decisions.md`): untouched.

## Visual & Bounding-Box QA
- Verified live `http://localhost:3100/watch` via headless Chrome CDP: `consoleErrors: []`, `pageErrors: []`, `0px` horizontal overflow at `1440x900`, `1280x800`, `1024x768`, and `390x844`.
- Verified **262** settled-geometry layout scenarios using the live compiled CSS stylesheets across **11 viewports** (`1440x900`, `1410x800`, `1366x768`, `1300x800`, `1280x800`, `1245x800`, `1220x800`, `1100x800`, `1024x768`, `761x800`, `390x844`), **2 locales** (`en` and `ta`), real 17x17 SVG icons inside `.watch-layer-btn` and `.lgbtn`, the exact 79-char `MAP_ATTRIBUTION`, 2-digit plot count `10/24`, tall `.rc` (`min-height: 480px`), and `syncDockHeight()` `--watch-dock-h`:
  - `totalScenarios: 262, failureCount: 0, failures: []`
  - `workHidden: { opacity: "0", pointerEvents: "none", visibility: "hidden" }`
  - `atlasWideHidden: { opacity: "0", pointerEvents: "none", visibility: "hidden" }`
- Visually inspected `1440x900` (collapsed, open, wide + assistant open), `1024x768` (wide + expanded rail + tall `.rc` + 2-line wrapped attribution), and `390x844` (mobile bottom nav with dock hidden).

## Review Notes & Follow-ups
- Final read-only `blind-review`: `PASS` (`must_fix: []`).
- Non-blocking `should_fix` follow-ups (auto-decided, pending review):
  1. Add `flex: none` on `.watch-page .watch-layer-btn > svg` and `min-width: 0` on `.watch-page .watch-layer-btn > span:not(.wl-dot)` so the icon never shrinks under extreme narrow widths in `si`/`ta`.
  2. Confirm whether keeping compact wrapped map attribution visible when `atlas-open` leaves a `>= 260px` corridor at `<= 1480px` (`lp=wide`) or `<= 1000px` (`lp=collapsed`) is preferred over hiding attribution alongside the dock in those corridors.
  3. Add a brief inline comment noting `ResizeObserver` on `.watch-bottom-dock` already tracks `rail-wide` and label-length wraps.
  4. Visually spot-check `1001px..1240px` in Tamil with `lpState="collapsed"` and `body.rail-wide` for extra horizontal margin between `.cmdbar` and `.mapctl`.
