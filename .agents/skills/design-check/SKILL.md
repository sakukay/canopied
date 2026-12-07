---
name: design-check
description: >-
  Verifies Canopied web and mobile PWA screens using the built-in browser
  subagent at phone (390x844) and laptop (1440x900) viewports against
  ui-standards tokens, Route B baseline screenshots in docs/design-reference/,
  and the 14-point design QA gate. Use whenever frontend UI screens or styles
  are built or changed.
---

# Visual & Responsive Design Check

Use this skill after any frontend UI slice before opening a PR.

## Step 1: Start Local Server (Windows Sandbox Rule)
- On Windows, a dev server started inside the sandbox cannot be reached by the `browser` subagent.
- Start the Next.js dev/production server with `BypassSandbox: true` (as a daemon or background task) on `http://localhost:3000`, and stop it once verification finishes.

## Step 2: Run Built-In `browser` Subagent (`Model: "flash"`)
Delegate verification to the `browser` subagent (`Model: "flash"`) for every affected route (`/`, `/check`, `/watch`):
1. **Phone viewport (`390x844`)** and **Laptop viewport (`1440x900`)**.
2. Test with **`prefers-reduced-motion: reduce`** enabled when capturing comparison screenshots.
3. Verify zero uncaught console errors and zero horizontal overflow (`document.documentElement.scrollWidth <= window.innerWidth`).
4. Exercise interactive flows & non-happy states:
   - Tab 1 (`/check`): language switch (`EN | සිංහල | தமிழ்` and `?lang=si`), GPS denied fallback, bottom sheet open/close, 48px tap targets, sticky bottom CTA, offline save & delete button, PWA `manifest.webmanifest` HTTP 200.
   - Tab 2 (`/watch`): new signup empty state (`Upload supplier plots` + `Try a sample`), Esri map with permanent visible attributions (`Esri, Maxar, Earthstar Geographics, OpenStreetMap, EU JRC, WDPA, HDX`), Plot Inspection Modal (`Compare 2020 vs today`), `Atlas` docked right rail (zero floating corner bubble), Volume checks, Export sign-off lock.
5. Capture screenshots at both viewports.

## Step 3: Compare Against Tokens, 14-Point Gate & Baselines
1. Check `frontend/src/app/tokens.css` uses `--color-*: initial` and all rendered colors match locked daylight-only tokens (no dark mode, no glassmorphism, no emoji, no long dashes).
2. If baseline PNGs exist in `docs/design-reference/`, compare the new screenshots against them (and re-check previously approved screens for regressions).
3. Record any intentional or pending visual difference in `docs/design-deviations.md` with status `Pending`, `Approved`, or `Known Gap`.
4. Verify all 14 points in `.agents/skills/ui-standards/SKILL.md` §5.

## Step 4: Route B Baseline Lock (Initial Shell Slices Only)
When building initial static Route B shells for `/`, `/check`, and `/watch`:
- Present the verified `390x844` and `1440x900` screenshots to the lead for approval.
- Once approved, save baseline PNGs into `docs/design-reference/` (e.g., `welcome-desktop-1440.png`, `check-mobile-390.png`, `watch-desktop-1440.png`).
