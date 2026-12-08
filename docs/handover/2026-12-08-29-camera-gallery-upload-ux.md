# Handover: 2026-12-08 - Issue #29 (`fix/29-camera-gallery-upload-ux`)

## Done
- **RAM-Only Camera Helper & Modal (`frontend/src/lib/cameraCapture.ts`, `frontend/src/components/ui/CameraCaptureModal.tsx`):**
  - Implemented UI-free camera utilities (`requestCameraStream`, `classifyCameraError`, `stopMediaStream`, `selectNextVideoDevice`, `buildCapturedPhotoFile`) with zero new npm dependencies.
  - Built `CameraCaptureModal` using native `navigator.mediaDevices.getUserMedia` (rear camera ideal constraint with laptop/USB webcam fallback), `<video autoPlay playsInline muted>` live preview gated by `videoReady` (`videoWidth > 0 && videoHeight > 0`), `<canvas>.toBlob("image/jpeg", 0.9)` capture strictly in RAM (`File`), multi-camera switch, **Capture**, **Retake / Use photo**, synchronous permission-denied / no-camera fallback picker trigger, portal layering (`z-[1300]`) with capture-phase `Escape` handling, object URL revocation, and guaranteed `MediaStreamTrack.stop()` cleanup.
- **Reusable 2-Option Capture Control (`frontend/src/components/ui/MediaCaptureButtons.tsx`):**
  - Replaced single `capture="environment"` upload triggers with explicit `>=48px` **Take photo** (opens `CameraCaptureModal`) and **Choose file / Gallery** (`<input type="file">` with NO `capture` attribute) buttons.
- **Wired Across Upload Entry Points & Trilingual Copy (`DeedUploadCard.tsx`, `AtlasSpeakSnapBar.tsx`, `PlotCheckClient.tsx`, `PlotInspectionModal.tsx`, `frontend/messages/{en,si,ta}.json`):**
  - Wired `MediaCaptureButtons` into Tab 1 deed/permit upload (`DeedUploadCard`), Tab 1 top Speak/Snap bar (`AtlasSpeakSnapBar` -> `PlotCheckClient`), and Tab 2 RAM-only canopy inspection (`PlotInspectionModal`, with `isBatchApproved` lock and image-only fallback labels).
  - Added matching EN/SI/TA labels and error strings with zero long dashes, zero emoji, and zero hardcoded brand/assistant names.
- **Google Sign-In Clarification (`frontend/src/components/watch/WatchAuthGate.tsx`):**
  - Added the helper caption `"Signs in or creates a new isolated workspace automatically."` beneath `Continue with Google` and cleared pending registration state in `handleGoogleAuth`.
- **Automated Tests (`frontend/scripts/test-camera-capture.mjs`, `frontend/package.json`):**
  - Added 6 unit/hygiene tests covering camera stream fallback, error classification, device switching, RAM file naming, zero `capture=` attributes across `frontend/src/**/*.tsx`, Google sign-in caption presence, and EN/SI/TA key/copy hygiene parity.

## Checks Run
- `.\.venv\Scripts\ruff.exe check backend scripts`: `All checks passed!` (exit 0).
- `$env:AUTH_MODE='test'; .\.venv\Scripts\pytest.exe backend/tests -q`: **101 passed in 143.13s** (exit 0).
- `pnpm --dir frontend test`: **16 passed, 0 failed** (`test-next-config-and-sw.mjs` + `test-camera-capture.mjs`).
- `pnpm --dir frontend lint`: `No ESLint warnings or errors` (exit 0).
- `pnpm --dir frontend typecheck`: `tsc --noEmit` exit 0.
- `pnpm --dir frontend build`: `Compiled successfully`, `Generating static pages (7/7)`.
- Repo & copy hygiene: `git ls-files backend/data` returned `backend/data/README.md` only; copy hygiene scan returned `HYGIENE_OK 41`.
- Browser verification (`browser` subagent, `Model: "flash"` on `next start -p 3010` and `next start -p 3011`):
  - `/check` (`390x844` & `1440x900`, EN/SI/TA): HTTP `200`, `0` horizontal overflow, `>=48px` **Take photo** and **Choose file / Gallery** buttons in both Speak/Snap bar and deed card, `capture=null` on all 3 `<input type="file">` elements, `CameraCaptureModal` `videoReady` gate + `Capture` -> `Retake` & `Use photo` (`>=48px`) -> `Retake` -> `Escape` close verified with `0` uncaught console errors. (Host camera auto-granted permission, so the permission-denied/no-camera fallback branch was verified via unit tests.)
  - `/watch` (`390x844` & `1440x900`): HTTP `200`, `0` horizontal overflow, `0` uncaught console errors, `Continue with Google` (`48px` height) and `"Signs in or creates a new isolated workspace automatically."` rendered cleanly directly below.

## Review Outcome
- Parallel blind review (`review_gate.py`):
  - **Round 1:** `FAIL` (2 `must_fix` in `CameraCaptureModal.tsx`: double `getUserMedia` cycle from updating `activeDeviceId` inside effect, and `setTimeout` breaking synchronous user activation on fallback file picker).
  - **Round 2:** **PASS** (`0 must_fix`, `0` security `should_fix` across Code & FRD and Security & Privacy reviewers).

## Auto-Decided, Pending Review
- **Auto-decided, pending review (1 - Issue #29):** Separated `requestedDeviceId` state from `detectedDeviceIdRef` in `CameraCaptureModal.tsx` and gated frame capture on `videoReady` (`videoWidth > 0 && videoHeight > 0`) so initial camera startup calls `getUserMedia` once and never captures a blank frame before video decode.
- **Auto-decided, pending review (2 - Issue #29):** Kept legacy i18n keys `check.deedChoose` and `check.snapQuickBtn` in `frontend/messages/{en,si,ta}.json` and imperative `openCamera`/`openFilePicker` handles on `DeedUploadCard`/`MediaCaptureButtons` for backward compatibility.

## Proposed Spec / FRD Changes
- None.

## Exact Next Step
- Pick up Issue `#30` (`fix/30-atlas-voice-and-composer`): RAM-only voice transcription, multi-input composer, and clean FTS5 citations.
