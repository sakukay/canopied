# Handover: 2026-12-08 - Issue #27 (`fix/27-sw-cache-and-apphosting-auth`)

## Done
- **Service Worker v2 & Local Dev Cache Safety (`frontend/public/sw.js`, `frontend/src/components/pwa/PwaSupport.tsx`):**
  - Bumped `CACHE_NAME` from `forest-check-shell-v1` to `forest-check-shell-v2` so returning browsers automatically purge `v1` on `activate`.
  - Added `isLocalHostname` (`localhost`, `127.0.0.1`, `[::1]`) and `isDevOrHmrRequest` (`/_next/webpack-hmr`, `/_next/static/webpack/`, `.hot-update.`, `/__nextjs_`) guards: local dev/host traffic skips precaching on `install`, purges `forest-check-shell-*` caches on `activate`, and bypasses fetch interception completely.
  - Switched non-local `/_next/static/*`, `/icons/*`, `/manifest.webmanifest`, `/apple-touch-icon.png`, and HTML navigations to network-first with offline cache fallback (falling back to cached `/check` on offline uncached navigations).
  - Updated `PwaServiceWorkerRegistrar` in `frontend/src/components/pwa/PwaSupport.tsx` to skip SW registration and actively unregister existing SWs + delete `forest-check-shell-*` caches when `process.env.NODE_ENV !== "production"`, while registering `/sw.js` with `{ updateViaCache: "none" }` and triggering `registration.update()` on local production previews.
- **Firebase App Hosting Web Config Fallback (`frontend/next.config.ts`):**
  - Exported `loadPublicRootEnv` and added `parseFirebaseWebappConfig` to parse `process.env.FIREBASE_WEBAPP_CONFIG` as a fallback for `NEXT_PUBLIC_FIREBASE_API_KEY`, `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN`, `NEXT_PUBLIC_FIREBASE_PROJECT_ID`, and `NEXT_PUBLIC_FIREBASE_APP_ID` whenever explicit `process.env` or repo-root `.env` values are unset or blank.
  - Preserved strict precedence (`process.env.NEXT_PUBLIC_*` > repo-root `.env` > `FIREBASE_WEBAPP_CONFIG`) and kept `frontend/apphosting.yaml` free of committed keys.
- **Automated Tests (`frontend/scripts/test-next-config-and-sw.mjs`, `frontend/package.json`, `backend/tests/test_gis_bootstrap.py`):**
  - Added `pnpm --dir frontend test` (`node --test scripts/test-next-config-and-sw.mjs`) with 10 unit tests covering `loadPublicRootEnv` fallback, precedence, partial overrides, malformed JSON handling, and `sw.js` lifecycle/fetch behavior on non-local vs. `localhost`/`127.0.0.1`.
  - Extended `test_deploy_configs_and_dockerfile_hygiene` in `backend/tests/test_gis_bootstrap.py` to assert `sw.js` v2/local-bypass markers and `next.config.ts` `FIREBASE_WEBAPP_CONFIG` support without `AIza` keys.

## Checks Run
- `.\.venv\Scripts\ruff.exe check backend scripts`: `All checks passed!` (exit 0).
- `$env:AUTH_MODE='test'; .\.venv\Scripts\pytest.exe backend/tests -q`: **101 passed in 148.76s** (exit 0).
- `pnpm --dir frontend test`: **10 passed, 0 failed** (`node --test scripts/test-next-config-and-sw.mjs`).
- `pnpm --dir frontend lint`: `No ESLint warnings or errors` (exit 0).
- `pnpm --dir frontend typecheck`: `tsc --noEmit` exit 0.
- `pnpm --dir frontend build`: `Compiled successfully`, `Generating static pages (7/7)`.
- Repo & copy hygiene: `git ls-files backend/data` returned `backend/data/README.md` only; tracked hygiene scan returned `HYGIENE_OK`.
- Browser verification (`browser` subagent, `Model: "flash"`):
  - Production preview (`next start -p 3008`): `/` (`1440x900`) and `/check` (`1440x900`, `390x844`) loaded and reloaded cleanly with HTTP `200`, `0` console errors, zero horizontal overflow, `/manifest.webmanifest` HTTP `200` (`display: "standalone"`, `start_url: "/check"`), and `/sw.js` HTTP `200` (`forest-check-shell-v2`). Note: `webview_browser` lacks `page.evaluate`, so `CacheStorage` keys were verified via unit tests in `test-next-config-and-sw.mjs`.
  - Local dev (`next dev -p 3009`): `/` (`1440x900`) and `/check` (`390x844`) loaded and reloaded cleanly with HTTP `200`, `0` `/sw.js` requests, `0` console/page errors (0 `Cannot read properties of undefined (reading 'call')`), and `/manifest.webmanifest` HTTP `200`.

## Review Outcome
- Parallel blind review (`review_gate.py`, Round 1): **PASS** (`0 must_fix`, `0 should_fix` across Code & FRD and Security & Privacy reviewers).

## Auto-Decided, Pending Review
- **Approved (1A - Issue #27):** Added `"test": "node --test scripts/test-next-config-and-sw.mjs"` in `frontend/package.json` using Node's built-in test runner and existing `typescript` devDependency (`ts.transpileModule`) so `next.config.ts` and `sw.js` regressions are testable without adding new npm packages.
- **Approved (2A - Issue #27):** In `PwaServiceWorkerRegistrar`, actively unregister existing service workers and purge `forest-check-shell-*` caches when `NODE_ENV !== "production"` so browsers with an older `v1` registration from local dev recover automatically on first load.

## Proposed Spec / FRD Changes
- None.

## Exact Next Step
- Verify the live Firebase App Hosting + Cloud Run staging deployment on phone and laptop (confirming `/watch` Auth via `FIREBASE_WEBAPP_CONFIG` and PWA install/reload), then run `.agents/skills/pre-public-audit/SKILL.md` on freeze day (Thu 10 Dec 2026, 12:00 PM) before flipping the repository public.
