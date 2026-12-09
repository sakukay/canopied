# Slice Handover: Issue #50 - Consolidated Live QA Polish (#50, #45, #41 Advisories)

- **Date:** 2026-12-09
- **Issues:** `#50`, `#45` (plus 2 minor `#41` advisories)
- **Branch:** `fix/50-live-qa-polish`
- **Target:** `develop` (`Closes #50`, `Closes #45`)

## 1. Done

### 1.1 Desktop Header True Centering (`frontend/src/styles/site.css`, `SiteHeader.tsx`)
- Switched `.hdr .wrap` above `860px` from asymmetric flex `margin-inline: auto` to CSS Grid (`grid-template-columns: 1fr auto 1fr`) with `.brandl { justify-self: start }`, `.hnav { justify-self: center }`, and `.hright { justify-self: end }`.
- Verified `Plot Check | Forest Watch | Contact us` stays mathematically centered (`<= 0.01 px` delta against rendered document center) across EN, SI, and TA.

### 1.2 Brand Favicon & PWA / Apple Icons (`frontend/src/app/icon.svg`, `frontend/public/`)
- Added `frontend/src/app/icon.svg` and regenerated `frontend/public/apple-touch-icon.png` (`180x180`), `frontend/public/icons/icon-192.png`, `icon-192-maskable.png`, `icon-512.png`, and `icon-512-maskable.png` directly from the exact `LogoMark` artwork (`#123524` badge + `#C9F24B` canopy with `#123524` stem/branches).
- Verified Next.js serves `/icon.svg` and `/manifest.webmanifest` cleanly with HTTP `200`.

### 1.3 Native-Script Language Switcher Pill (`LanguageProvider.tsx`, `SiteHeader.tsx`)
- Added `shortLabel` to `SUPPORTED_LANGUAGES` (`"EN"`, `"සිං"`, `"தமிழ்"`) and updated `SiteHeader.tsx` `.langp` to render `activeLanguage?.shortLabel`.

### 1.4 Mobile `StorageNoticeBanner` 2-Row Stacking (`StorageNoticeBanner.tsx`, `canopied.css`)
- Added `.storage-banner-card`, `.storage-banner-msg`, and `.storage-banner-actions` so phones (`<= 760px`) stack the Essential Storage Notice Banner cleanly into two rows: Row 1 with top-aligned shield icon + full-width message, and Row 2 with side-by-side 2-column `Privacy notice` and `Got it` buttons while keeping the single-row floating pill layout on desktop (`> 760px`).

### 1.5 Sinhala & Tamil Mobile Overflow Fixes (`site.css`, `canopied.css`, `check.css`, `watch.css`)
- Hid the signed-in `.hdr .hright .btn-dark` CTA button below `860px` (matching `.signin`; Forest Watch remains accessible in the mobile menu).
- Updated `.btn`, `.cta .btn`, and `.btns.one-row .btn` to wrap cleanly with `height: auto; min-height: var(--h); white-space: normal; text-align: center; line-height: 1.25` on mobile and in `html[lang="si"]` / `html[lang="ta"]`.
- Switched `.cta > div` and `.btns.one-row` to a 1-column stack below `760px` when `html[lang="si"]` or `html[lang="ta"]` is active, while preserving 50/50 2-column English button pairs.

### 1.6 Toast Icon Vertical Alignment (`canopied.css`, `ToastProvider.tsx`)
- Updated `.toast` to `align-items: flex-start; line-height: 1.4` with `flex-shrink: 0; margin-top: 2px` on `.toast .toast-icon` (and `.ph-fill`, `> svg`) so multi-line toasts align crisply with line 1.

### 1.7 Assistant Auto-Reply in Detected User Language (`atlas_policy.py`, `atlas_agent.py`, `ai_gateway.py`)
- Removed English-colliding tokens (`perch`, `rood`, `na`, `sinhala`, `rubber`, `en`) from `_SINGLISH_TERMS` / `_TANGLISH_TERMS` and added everyday Singlish/Tanglish chat verbs and particles (`eke`, `ewannada`, `ewanna`, `puluwan`, `kiyanna`, `karannada`, `ganna`, `yawanna`, `yawannada`, `mokada`, `koheda`, `eka`, `anuppa`, `anuppava`, `pannalama`, `pannunga`, `mudiyuma`, `idhu`, `ennoda`, `enaku`, `kaattu`, `theriyala`).
- Added `resolve_reply_language()` in `atlas_policy.py` mapping `"si"` / `"singlish"` -> `"si"` and `"ta"` / `"tanglish"` -> `"ta"` regardless of UI tab language.
- Wired `reply_lang` in `atlas_agent.py` across `check_hard_blocked_request()`, `check_off_topic_request()`, `_AtlasRunContext`, deterministic fallback replies (including Watchdog localization), `AtlasAssistResponse.language`, and `ai_gateway.generate_atlas_reply()`.
- Added photo/deed-sending workflow phrases to `_WORKFLOW_HELP_PHRASES` and strengthened `generate_atlas_reply()` system and user prompts to require natural native-script replies plus emoji stripping.

### 1.8 Issue #45: Vision `402`/`429` Fallback & Empty Low-Confidence List (`ai_gateway.py`, `DeedUploadCard.tsx`, `PlotCheckClient.tsx`)
- Added `_is_upstream_unavailable_or_quota_error()` handling `402`, `429`, `503`, and `RESOURCE_EXHAUSTED` in `extract_document_fields()`, `transcribe_audio()`, and `inspect_field_photo()` with calm temporary-unavailability messages (`"Document reader is temporarily unavailable. Please enter fields manually."` / `"Voice transcription is temporarily unavailable. Please type your message instead."`) without exposing raw errors, keys, or PII and without incrementing quota counters.
- Updated `DeedUploadCard.tsx` (`showLowConfidenceList`) and `PlotCheckClient.tsx` (`FILL_FORM` `filledAny` guard) so empty 11-field low-confidence lists stay hidden when `degraded === true` and `0` fields were extracted.

### 1.9 Minor `#41` Advisories (`check.css`, `WatchForestMap.tsx`, `ForestWatchClient.tsx`)
- Added `@media (max-width:760px)` `.wz.wide` and `.wz.min` overrides in `frontend/src/styles/check.css` matching `watch.css` so resizing from desktop minimized/wide down to phone width never hides the Plot Check sheet.
- Added positive vertical padding clamp (`maxBottomPad`) in `WatchForestMap.tsx` `getWatchPadding()` and skipped `fitPlots()` in `ForestWatchClient.tsx` when `lpSheet` is snapped to `full` (`idx === 2`).

## 2. Browser Visual QA Captures

Verified on the production Next.js server across `1440x900`, `390x844`, and `360x740` with zero horizontal overflow (`scrollWidth <= innerWidth`) across `/`, `/check`, `/how-it-works`, `/accuracy`, `/contact`, `/signin`, and `/watch` in EN, SI (`?lang=si`), and TA (`?lang=ta`):

| Surface / State | Viewport | Screenshot |
| --- | --- | --- |
| Desktop header centering (`EN`) | `1440x900` | ![Desktop 1440 EN](screenshots/50/desktop-1440-en.png) |
| Mobile StorageNoticeBanner & EN 50/50 buttons | `390x844` | ![Mobile 390 EN Banner](screenshots/50/mobile-390-en-banner.png) |
| Mobile Home Sinhala (`සිං` pill + 1-col stack) | `360x740` | ![Mobile 360 Home SI](screenshots/50/mobile-360-home-si.png) |
| Mobile Home Tamil (`தமிழ்` pill + 1-col stack) | `360x740` | ![Mobile 360 Home TA](screenshots/50/mobile-360-home-ta.png) |
| Mobile Tamil `.toast` alignment | `390x844` | ![Mobile 390 TA Toast](screenshots/50/mobile-390-ta-toast.png) |
| Mobile Plot Check Sinhala | `390x844` | ![Mobile 390 Check SI](screenshots/50/mobile-390-check-si.png) |

## 3. Checks Run (Done Gate)

- `.\.venv\Scripts\ruff.exe check backend` -> `All checks passed!` (exit `0`)
- `$env:AUTH_MODE="test"; .\.venv\Scripts\pytest.exe backend/tests -v` -> `110 passed in 143.83s` (exit `0`, including all 4 tests in `test_benchmark_50_plots.py` for 50/50 benchmark green, plus new #50 and #45 tests)
- `git ls-files backend/data` -> `backend/data/README.md` only (exit `0`)
- `pnpm --dir frontend lint` -> `No ESLint warnings or errors` (exit `0`)
- `pnpm --dir frontend typecheck` -> `tsc --noEmit` passed (exit `0`)
- `pnpm --dir frontend test` -> `42` passed, `0` failed, `0` skipped across 9 scripts (exit `0`)
- `pnpm --dir frontend build` -> `next build` succeeded, 13 routes including `/icon.svg` and `/manifest.webmanifest` (exit `0`)

## 4. Blind Review Outcome

- **Verdict:** `PASS` (`0 must_fix` across both Code & FRD Reviewer and Security & Privacy Reviewer).
- Optional non-blocking note from Code & FRD Reviewer: `_localized_voice_degraded_reply` in `backend/app/services/atlas_agent.py` could optionally distinguish temporary unavailability in Sinhala/Tamil when `transcription.degraded_reason` indicates `402`/`429`/`503`.

## 5. Auto-Decided, Pending Review

- None. All changes implement the explicit acceptance criteria of Issues `#50` and `#45` plus the 2 minor `#41` advisories.

## 6. Proposed Spec / FRD Changes

- None.

## 7. Exact Next Step

- Spot-check authenticated `/watch` phone view after the next live preview deploy and run `.agents/skills/pre-public-audit/SKILL.md` on freeze day (Thu 10 Dec 2026, 12:00 PM) before flipping the repository public.
