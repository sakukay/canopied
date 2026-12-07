# Design Deviations & Known Gaps

Tracks every intentional or pending visual difference compared to approved Route B baselines in `docs/design-reference/`.

## Approved Deviations (Do Not Re-Flag in `design-check`)
*(Populated once human review confirms any approved deviation from the baseline captures.)*

## Pending Review
- **Route B Baseline Captures (Issue #7):** 7 baseline screenshots (`welcome-desktop-1440.png`, `welcome-mobile-390.png`, `check-mobile-390.png`, `check-desktop-1440.png`, `watch-empty-desktop-1440.png`, `watch-desktop-1440.png`, `watch-mobile-390.png`) saved to `docs/design-reference/` for lead visual sign-off.
- **Route B `/watch` Auth & Sample Shell (Issue #7):** `/watch` renders a Sign In / Create Account modal preview and labeled `Sample data` batches (`Clean batch`, `Near a rainforest`, `Replanted plots`) pending live Firebase JWT enforcement (Issue #9) and live Firestore/GEE batch execution (Issue #10).

## Known Gaps
- **`prefers-reduced-motion` runtime emulation in headless verification:** `globals.css` enforces `@media (prefers-reduced-motion: reduce)` CSS rules, while the headless `webview_browser` driver does not expose `page.emulateMedia()` at runtime.
- **Live 50-plot benchmark table in `How it works & accuracy` modal:** Modal currently states that live benchmark telemetry wires in Issue #12 (`GET /api/v1/system/benchmark`) rather than displaying static placeholder numbers.
