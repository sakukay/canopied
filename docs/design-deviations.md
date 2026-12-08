# Design Deviations & Known Gaps

Tracks every intentional or pending visual difference compared to approved Route B baselines in `docs/design-reference/`.

## Approved Deviations (Do Not Re-Flag in `design-check`)
- **Route B Baseline Captures (Issue #7, Approved 2026-12-07):** 7 baseline screenshots (`welcome-desktop-1440.png`, `welcome-mobile-390.png`, `check-mobile-390.png`, `check-desktop-1440.png`, `watch-empty-desktop-1440.png`, `watch-desktop-1440.png`, `watch-mobile-390.png`) in `docs/design-reference/` approved as working Route B baselines.
- **Route B `/watch` Auth & Sample Shell (Issue #7, Approved 2026-12-07; Auth Gate updated in Issue #9, 2026-12-08):** `/watch` now enforces the dedicated Firebase Authentication Sign In / Create Account gate (`WatchAuthGate`) before rendering the Supply & Forest Watch workspace, replacing the Issue #7 preview auth modal. Once signed in, the workspace still renders labeled `Sample data` batches (`Clean batch`, `Near a rainforest`, `Replanted plots`) pending live Firestore/GEE batch execution (Issue #10).
- **Issue #8 `/check` Offline Queue, Village Search & Export Controls (Approved 2026-12-08):** Added `Draw land corners` button alongside `Capture My Location` and `Upload map file`, Village / GN search fallback panel in Step 1, `Save for later (works without internet)` and `Saved plots on this phone` (`OfflineDraftQueueCard`) queue section, and Land Report / Fix Card / Form `RC123` print and HTML/GeoJSON download buttons in `VerdictResultPanel`. All controls follow `tokens.css`, `>=48px` tap targets, zero emoji, zero long dashes, and 0 horizontal overflow at `390x844` and `1440x900`.
- **Issue #11 `/check` Embedded Speak-or-Snap Action Bar (`AtlasSpeakSnapBar`, Approved 2026-12-08):** Replaced the static quick-start bar at the top of `/check` with the embedded Speak-or-Snap bar (`Speak` MediaRecorder RAM-only voice button, `Snap deed or permit`, `Map & paper help`, EN/SI/TA/Singlish/Tanglish input box, `Ask {assistant}`, 3 starter chips, inline cited reply + `See how {assistant} checked this` trace). Follows `tokens.css`, `>=48px` tap targets, zero floating bubble, zero emoji, zero long dashes, and `0` horizontal overflow at `390x844` (`375.2px <= 390px`) and `1440x900` (`1424.8px <= 1440px`).

## Pending Review
*(None currently pending.)*

## Known Gaps
- **`prefers-reduced-motion` runtime emulation in headless verification:** `globals.css` enforces `@media (prefers-reduced-motion: reduce)` CSS rules, while the headless `webview_browser` driver does not expose `page.emulateMedia()` at runtime.
- **Live 50-plot benchmark table in `How it works & accuracy` modal:** Modal currently states that live benchmark telemetry wires in Issue #12 (`GET /api/v1/system/benchmark`) rather than displaying static placeholder numbers.
