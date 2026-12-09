# Handover: 2026-12-09 - Issue #36 (`feat/36-design-kit-and-shell`)

## Done
- **Packages, Self-Hosted Fonts & Brand/Manifest Alignment (`frontend/package.json`, `frontend/public/fonts/`, `frontend/src/config/brand.ts`, `frontend/src/app/manifest.ts`):**
  - Installed `@phosphor-icons/react` (`^2.1.10`) and `motion` (`^15.0.1`).
  - Copied all 10 self-hosted `.woff2` font files (`Geist` variable latin + latin-ext, `Noto Sans Sinhala` 400-700, `Noto Sans Tamil` 400-700) into `frontend/public/fonts/`.
  - Added configurable `BRAND.contactEmail` (`NEXT_PUBLIC_CONTACT_EMAIL || "canopied-support@googlegroups.com"`) in `frontend/src/config/brand.ts`.
  - Updated `frontend/src/app/manifest.ts` and `frontend/src/app/layout.tsx` viewport `themeColor` to `#123524` and `background_color` to `#ECEFEA`.
- **Ported Prototype Stylesheets & Tailwind v4 Tokens (`frontend/src/styles/{canopied,app,site}.css`, `frontend/src/app/tokens.css`, `frontend/src/app/globals.css`):**
  - Ported `canopied.css`, `app.css` (including shared `.modal` dialog styles), and `site.css` with `/fonts/*.woff2` URLs wrapped cleanly inside `@layer base` / `@layer components` so existing unmigrated `/`, `/check`, and `/watch` routes remain intact.
  - Aligned `tokens.css` (`--color-*: initial`) and `globals.css` with the approved palette (`#123524`, `#C9F24B`, `#ECEFEA`, `#11784C`, `#A86400`, `#C1352A`) and self-hosted font stacks.
- **Label Helpers & Reusable Design Kit (`frontend/src/lib/humanLabels.ts`, `frontend/src/lib/panelSize.ts`, `frontend/src/components/kit/`):**
  - Created `humanLabels.ts` mapping all 8 `CASE_*` rule IDs, 21 backend tools, and 3 `BLOCK_*` codes into plain-language `en`, `si`, and `ta` labels plus `humanizeIdentifier` fallback.
  - Created `panelSize.ts` and 11 reusable design-kit modules (`LogoMark`, `Button`/`IconButton`, `Chip`/`StatusDot`/`DesignOnlyBadge`, `Field`/`InputBox`/`PasswordInput`/`CheckboxCard`, `SegmentedControl`, `Panel`/`usePanelSize`, `Tile`/`CountUpNumber`, `PopoverMenu`, `DialogModal`, `ToastProvider`/`useToast`, `MotionPrimitives`, and `index.ts`).
- **Global Language Context & Shared App Shell (`frontend/src/components/i18n/LanguageProvider.tsx`, `frontend/src/components/shell/`, `frontend/src/app/shell-preview/page.tsx`):**
  - Built `LanguageProvider` synced to `localStorage` (`cnp.lang` and `plot_check_lang`), URL `?lang=`, and `<html lang>` (`1.65` Sinhala/Tamil line-height), wired into `app/layout.tsx` alongside `ToastProvider`.
  - Built `AssistantOrb`, `AppRail` (`72px`/`244px` persisted, hover tooltips, language popover, user initials menu, assistant orb slot, and mobile top-right triggers), `AssistantPanel` (wired to live `assistWithAtlas`, bounded `<=6`-turn history, `FormattedReplyText`, inline citations, human-readable trace accordion, `SpeechRecognition` + RAM-only `MediaRecorder` `.voice` overlay, RAM-only `CameraCaptureModal`/file attachment, server hard-block banner, and `Earlier chats` `design only` drawer), and the `/shell-preview` verification route.
- **Unit & Hygiene Tests (`frontend/scripts/test-design-kit.mjs`):**
  - Added automated coverage for `humanLabels`, `panelSize`, self-hosted font presence, manifest/token/brand assertions, zero `dangerouslySetInnerHTML`, zero long dashes (`U+2013`/`U+2014`), zero emoji, and zero hardcoded brand/assistant strings.

## Checks Run
- `.\.venv\Scripts\ruff.exe check backend`: `All checks passed!` (exit `0`).
- `$env:AUTH_MODE='test'; .\.venv\Scripts\pytest.exe backend/tests`: **103 passed in 53.11s** (including `4/4` in `backend/tests/test_benchmark_50_plots.py`).
- `pnpm --dir frontend lint`: `No ESLint warnings or errors` (exit `0`, run after final edit).
- `pnpm --dir frontend typecheck`: `tsc --noEmit` exit `0` (run after final edit).
- `pnpm --dir frontend test`: **23 passed, 0 failed** (`test-next-config-and-sw.mjs`, `test-camera-capture.mjs`, `test-atlas-chat.mjs`, `test-design-kit.mjs`, run after final edit).
- `pnpm --dir frontend build`: `Compiled successfully`, `Generating static pages (8/8)` (run after final edit).
- `git ls-files backend/data`: returned `backend/data/README.md` only.
- Side-by-side browser verification (`http://localhost:8765` prototype vs `http://localhost:3005` live build):
  - Verified `/shell-preview` at `1440x900`, `1280x800`, and `390x844` (`0` console errors; rail expand/collapse, 3-size panel + `.ptab` restore, `SegmentedControl`, `AssistantOrb` states, `AssistantPanel` wide/history/voice overlay, `DialogModal`, `Toast`, `LanguageProvider` switcher) and verified `/`, `/check`, `/watch` (`0` console errors) plus `/manifest.webmanifest` HTTP `200`.
  - Fixed 3 initial visual discrepancies (`.panel > .psz` top-right alignment, composer `<textarea>` scrollbar chrome, and mobile `SegmentedControl` width/padding) and re-verified clean `1440x900` and `390x844` captures (`step_90_shot_1_final_1440x900.png`, `step_90_shot_2_final_390x844.png`, `final_step_94.png`).

## Review Outcome
- Parallel read-only blind review (`review_gate.py`):
  - **Round 1:** `FAIL` (2 `must_fix`: `.seg` mobile sizing + `pr-24` panel header padding, and missing `1440x900` screenshot in review packet). Fixed both plus all `should_fix` items (`inert` on closed overlays, narrowed file `accept` filter, RAM `audioChunksRef` cleanup on cancel, `DialogModal` focus restore) and re-verified in browser.
  - **Round 2:** **PASS** (`0 must_fix` across Code & FRD and Security & Privacy reviewers). Applied the remaining `DialogModal.tsx` `onCloseRef` stability improvement and re-ran full frontend lint/typecheck/test/build cleanly.

## Auto-Decided, Pending Review
- **Temporary `/shell-preview` verification route (`frontend/src/app/shell-preview/page.tsx`, `frontend/src/components/shell/ShellPreviewClient.tsx`, `frontend/src/components/layout/AppHeader.tsx`):** Added a noindex `/shell-preview` route (with `AppHeader` suppressed on that path only) so the Design Kit and App Shell could be verified side-by-side against the prototype in Slice 1 without altering existing `/`, `/check`, or `/watch` layouts prior to Slices 2-4. Intended to be removed after Slices 2-4 complete.

## Proposed Spec / FRD Changes
- None (approved visual system override is already recorded in `docs/design-deviations.md`).

## Exact Next Step
- Await product owner review of Slice 1 screenshots/handover, then execute **Issue #37** (UI Redesign Slice 2 - Plot Check) off `develop`.
