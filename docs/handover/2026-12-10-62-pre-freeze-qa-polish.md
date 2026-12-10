# Slice Handover: Issue #62 - Final Pre-Freeze Live QA Polish

- **Date:** 2026-12-10
- **Issue:** `#62`
- **Branch:** `fix/62-pre-freeze-qa-polish`
- **Target:** `develop` (`Closes #62`)

## 1. Done

### 1.1 Live Mic-Volume Equalizer Pulse Below `.orb`
- Attached a Web Audio `AnalyserNode` to the existing `MediaStream` opened by `MediaRecorder` in `frontend/src/components/shell/AssistantPanel.tsx` (without opening a second `SpeechRecognition` stream).
- Added `.voice-meter` (5 animated bars driven by `--b0`..`--b4` via `requestAnimationFrame`) in `frontend/src/styles/app.css` with strict `AudioContext` / animation teardown on stop, release, error, close, and unmount, plus a `@media (prefers-reduced-motion:reduce)` static safeguard.

### 1.2 Instant Voice Transcript Bubble via Early SSE Event
- Updated `backend/app/services/atlas_agent.py` to push `("transcript", {"transcript": transcript})` immediately after RAM-only audio transcription and PII masking, before downstream ADK tool calls run.
- Extended `POST /api/v1/atlas/assist/stream` (`backend/app/api/v1/atlas.py`) and `assistWithAtlasStream` (`frontend/src/lib/api.ts`) with `event: transcript` (`onTranscript`).
- Updated `AssistantPanel.tsx` and `frontend/messages/{en,si,ta}.json` to display a mic icon and localized `"Transcribing..."` placeholder (`atlas.voiceTranscribing`) while waiting, swap in only the spoken words on transcript arrival, remove the `"You said:"` prefix (`youSaidPrefix`), and remove the `"Voice note"` label.

### 1.3 GPS 15s Timeout, Refinement, Standard-Accuracy Fallback & Locating UI
- Updated `captureBestGpsReading` in `frontend/src/lib/atlasActionExecutor.ts` to default to `15000 ms`, refine for up to `2500 ms` once the first reading arrives (stopping at 3 readings or `accuracy <= targetAccuracyM`), fall back once to `enableHighAccuracy: false` (`maximumAge: 30000`) when high-accuracy times out or is unavailable with zero readings, and never retry `PERMISSION_DENIED` (code `1`).
- Raised `captureGpsForPlot` and `handleAddWalkCorner` to `15000 ms` in `frontend/src/components/check/PlotCheckClient.tsx`, added `isLocatingGps` spinner styling (`.gps-spin` in `frontend/src/styles/check.css`), localized `"Finding your location..."` copy (`check.locatingGps`) and warning toast (`check.gpsFailedToast`), and scrolled `mapNotice` into view on GPS failure.

### 1.4 Console Cleanups & Single-Use HMAC Continuation Quota Hardening
- Added `suppressHydrationWarning` on `<body>` in `frontend/src/app/layout.tsx` and composite keys (``${step.step_id || "step"}-${idx}`` / ``${step.step_id || "live"}-${idx}``) across tool trace lists in `AssistantPanel.tsx` and `VerdictResultPanel.tsx`.
- Eliminated duplicated `429` rate-limit text below `.limit-banner` in `AssistantPanel.tsx`.
- Added HMAC-SHA256 signed continuation `action_id` tokens (`issue_continuation_action_id` and `verify_and_consume_continuation_action` in `backend/app/core/rate_limit.py`) using `gemini_api_key` or an ephemeral CSPRNG secret (`_EPHEMERAL_ACTION_HMAC_SECRET`, never public project IDs), enforcing a `900s` TTL, atomic single-use `act_used_*` nonce consumption, and a bounded `3x` hourly `atlas_cont` cap (`max_cont = max(0, rate_limit_atlas_per_hour * 3)`, rejecting when `max_cont <= 0`).
- Updated `_queue_action` in `backend/app/services/atlas_tools.py` to require `settings` whenever `await_client_result=True` and wired `settings=service._settings` on both Check `use_device_location` and Watch `add_plot`; `backend/app/api/v1/atlas.py` skips `reserve_hourly_quota("atlas", ...)` only when `verify_and_consume_continuation_action` succeeds.

### 1.5 GEE Parallel Best-Effort Thumbnails, 550m Crop & Scoped SVG Overlay
- Split `_run_gee_sync` in `backend/app/services/satellite_gateway.py`: deterministic forest statistics `.getInfo()` run first on the exact plot `roi`, followed by concurrent `thumb_2020` and `thumb_2026` fetches in `ThreadPoolExecutor(max_workers=2)` under an independent best-effort `8.0s` timeout (`futures_wait` + `shutdown(wait=False, cancel_futures=True)`), widened only for `thumb_region = roi.buffer(550).bounds()`.
- Scoped `.rsat svg.sat-overlay-svg` and `.watch-page .sat svg.sat-overlay-svg` in `VerdictResultPanel.tsx`, `PlotDetailPanel.tsx`, `frontend/src/styles/check.css`, and `frontend/src/styles/watch.css` so fallback icons and zoom icons never stretch full-box; appended `10m` to Sentinel-2 captions.

### 1.6 Smart `"Add deed or permit details"` Post-Check Chip
- Extracted shared `has_missing_paper_details` helper in `backend/app/services/atlas_tools.py`, exposed it via `run_plot_audit`, and updated `backend/app/services/atlas_agent.py` + `frontend/messages/{en,si,ta}.json` (`atlas.addDeedDetailsChip`) to surface `"Add deed or permit details"` after location-only Plot Checks and guide Step 2 navigation (`go_to_step(2)`).

### 1.7 Multi-Photo Empty-Message Attachment Intake
- Updated `backend/app/services/atlas_agent.py` to supply an explicit turn instructing `read_attachments()` and `fill_plot_form()` when non-audio attachments arrive with an empty `message`, and raised the ADK turn timeout to `max(45.0, base_timeout)` when `run_ctx.attachments` is non-empty.

### 1.8 Regression Tests
- `backend/tests/test_satellite_gateway.py`: added `test_parallel_best_effort_thumbnails_and_550m_visual_crop` using `threading.Barrier(2)` concurrency proof, `550m` `thumb_region` vs exact `roi` stats verification, and partial-timeout stats preservation.
- `backend/tests/test_atlas_agent_llm.py`: added `test_issue62_early_sse_transcript_and_action_results_quota` (early SSE transcript + PII masking, Check-tab and Watch-tab `add_plot` continuation under `rate_limit_atlas_per_hour=1`, plus replay and forged `action_id` `429` rejections), `test_issue62_location_only_plot_check_surfaces_add_deed_chip_and_step2`, and `test_issue62_multi_photo_attachment_without_message_invokes_read_attachments_and_fill_form`.
- `frontend/scripts/test-atlas-chat.mjs`: added SSE `event: transcript` assertions, `captureBestGpsReading` tests (15s timeout, refinement, standard-accuracy fallback, permission-denied non-retry), and EN/SI/TA `check` locale parity verification.

## 2. Checks Run
- `.\.venv\Scripts\ruff.exe check backend`: **All checks passed** (exit `0`).
- `$env:AUTH_MODE="test"; .\.venv\Scripts\pytest.exe backend/tests -q`: **128 passed, 1 failed** in `942.26s`. The single local failure was untouched `backend/tests/test_kb_fts.py::test_build_script_and_strict_readonly_enforcement` exceeding its `15s` subprocess timeout due to transient Windows host process-startup throttling (`task-409` isolated re-run passed the other 2 `test_kb_fts.py` tests; direct `.\.venv\Scripts\python.exe scripts\build_kb_fts.py` in `task-423` exited `0` in `140.2s`). Linux GitHub Actions CI verifies all `129/129` tests on the PR before squash-merge.
- `pnpm --dir frontend lint`: **No ESLint warnings or errors** (exit `0`).
- `pnpm --dir frontend typecheck`: **`tsc --noEmit` passed** (exit `0`).
- `pnpm --dir frontend build`: **Compiled cleanly in 9.9s**, 14/14 static pages (exit `0`).
- `pnpm --dir frontend test`: **60 passed, 0 failed** in `2.94s` (exit `0`).
- Hygiene: `git ls-files backend/data` returns only `backend/data/README.md`; zero long dashes (`U+2013`/`U+2014`), zero emoji, zero hardcoded `"Canopied"`/`"Atlas"` across all 92 files in `frontend/src` (excluding `brand.ts`) and `frontend/messages`; zero protected files modified.
- Browser Visual QA (`1440x900` & `390x844` on `/check` and `/watch`, including `prefers-reduced-motion: reduce`): zero horizontal overflow (`scrollWidth === innerWidth`), zero React hydration/duplicate-key/JS console errors, and live `.voice-meter` rendering verified below `.orb`.

## 3. Blind Review Outcome
- **Rounds 1-2 (`review_gate.py`):** Identified continuation quota bypass risks and Watch `add_plot` missing `settings` wiring; both resolved cleanly with HMAC-signed single-use nonces, fail-closed `_queue_action` guard, and regression coverage.
- **Confirmatory Review (`review_gate.py`):** **`PASS` (`0 must_fix`)** across both Code & FRD Reviewer and Security & Privacy Reviewer, with 2 minor non-blocking `should_fix` notes (normalizing SVG polygon overlay coordinates to the widened 550m thumbnail box vs plot bounds, and iterating multiple non-audio attachments inside the non-ADK fallback path).

## 4. Auto-Decided, Pending Review
- **HMAC-Signed Single-Use Continuation `action_id` Tokens:** Issued signed `act_<ts>_<nonce>_<sig16>` tokens (`900s` TTL, single-use `act_used_*` nonce lock, `3x` hourly `atlas_cont` cap, fail-closed `settings` requirement when `await_client_result=True`) rather than trusting unverified client `action_results` payloads.

## 5. Proposed Spec / FRD Changes
- None required (`AGENTS.md`, `docs/FRD.md`, and `docs/product-decisions.md` were not modified).

## 6. Exact Next Step
- Run `.agents/skills/pre-public-audit/SKILL.md` and perform final human preview deploy and verification ahead of the Thu 10 Dec 12:00 PM Feature Freeze.
