# Slice Handover: Issue #67 - Forest Watch Guided Add-Plot Intake, Permit Validation, and GPS Guard

- **Date:** 2027-01-01
- **Issue:** `#67`
- **Branch:** `fix/67-watch-atlas-add-plot-intake`
- **Target:** `develop` (`Closes #67`)

## 1. Done

### 1.1 Turn-1 Multi-Attachment Reading on Forest Watch
- Enforced Turn-1 `read_attachments()` via `before_tool_callback` blocking other tools while unread attachments remain in RAM, a mandatory first-step prompt directive, and a post-turn safety net in `backend/app/services/atlas_agent.py`.
- Reconciled all attached files in one RAM-only pass (closing buffers in `finally:`) in `backend/app/services/atlas_agent.py` and `backend/app/services/atlas_tools.py`, distinguishing single-plot deed/permit pairs from multi-row supplier lists (`draft_plots_from_list`).
- Inferred legality tier deterministically (`Tier 1` when deed and valid 7-part RDD permit are both present, `Tier 2` for deed only or valid permit only, `Tier 3` otherwise) across `backend/app/services/ai_gateway.py` and `backend/app/services/atlas_tools.py`.

### 1.2 Live Add-Plot Drawer State and Form Sync (`FILL_ADD_PLOT_FORM`)
- Added `FILL_ADD_PLOT_FORM` to `ALLOWED_UI_ACTION_TYPES` and sanitized form payloads in `backend/app/domain/atlas_policy.py` (stripping `FORBIDDEN_FORM_KEYS`, validating `permit_code`/`permit_number`, and validating optional `proposed_pin` with `confirmed=False` and 6-decimal coordinates).
- Added `get_add_plot_state` and `fill_add_plot_form` tools (with zero `lat`/`lon` parameters, finite non-negative A-R-P checks, and low-confidence review highlights) in `backend/app/services/atlas_tools.py`, plus live drawer state injection in `backend/app/services/atlas_agent.py`.
- Added `frontend/src/lib/watchAddPlot.ts`, lifted `addPlotDraft` state in `frontend/src/components/watch/ForestWatchClient.tsx`, updated `frontend/src/components/watch/AddPlotPanel.tsx` (auto-expanding details, filled badge, amber low-confidence highlights, mismatch banner, deed extent hint, strict manual permit validation, and stale-warning clearing on edits), updated `frontend/src/lib/api.ts`, `frontend/src/lib/humanLabels.ts` (EN/SI/TA), and `frontend/src/styles/watch.css`.

### 1.3 Strict Deterministic RDD Permit Validation and Tier Integrity
- Added `validate_and_normalize_permit_code` and `is_valid_rdd_permit_code` in `backend/app/domain/permit.py` using the 7-part RDD permit regex (`YYYY/cycle/(NP|RP)/range/(S|E)/DISTRICT/serial`).
- Stripped placeholder/prose strings such as `"Title deed"` or `"Not provided"` to `None` before populating the form or staging `add_plot` in `backend/app/services/ai_gateway.py`, `backend/app/domain/atlas_policy.py`, `backend/app/services/atlas_tools.py`, and `backend/app/services/atlas_agent.py`.
- Clamped `legality_tier` deterministically in both `fill_add_plot_form` and `add_plot` (`Tier 3` when neither deed context nor valid 7-part permit is present, `Tier 2` when only one is present, `Tier 1` only when both are present) and blocked silent saves when `tier == 1` or the user claims an existing permit without a valid 7-part code.

### 1.4 Deterministic Pre-Save GPS-vs-Deed District/GN Mismatch Guard
- Added `LocationMismatchCheck` and `check_gps_vs_deed_location_guard` in `backend/app/domain/permit.py` covering `NOT_CHECKED`, `OUTSIDE_SRI_LANKA`, `DISTRICT_MISMATCH`, `GN_DIFF`, and `MATCH`.
- Enforced the HDX ADM4 `STRtree` check before staging `add_plot` confirmation cards (`backend/app/services/atlas_tools.py`), inside `_execute_confirmed_mutation` (`backend/app/services/atlas_agent.py`), and during Watch `CAPTURE_GPS` continuations, pushing `location_mismatch_warning` to `FILL_ADD_PLOT_FORM` with clear next steps and never fabricating GPS coordinates from village names.

### 1.5 Guided Watch Add-Plot Flow and `"capture current location"` Handling
- Updated Forest Watch assistant instructions in `backend/app/services/atlas_tools.py` to guide step by step (`Documents -> Location -> Review -> Confirm & Save`) without unrequested KB lectures.
- Added `_is_capture_location_request`, `use_device_location`, and `center_map_on_village` handling in `backend/app/services/atlas_agent.py` and `backend/app/services/atlas_tools.py`, routing `"capture current location"` to `CAPTURE_GPS` (15s timeout, live refs) without falling back to the generic scripted welcome message.

### 1.6 Regression Tests
- Added `test_validate_and_normalize_permit_code_rejects_placeholders` and `test_check_gps_vs_deed_location_guard` in `backend/tests/test_arp_and_permit.py`.
- Added 5 Issue #67 regression tests in `backend/tests/test_atlas_agent_llm.py` covering Turn-1 multi-attachment reconciliation, Add-Plot drawer state and form sync, placeholder permit rejection and tier integrity, pre-save HDX district mismatch blocking, and Watch `"capture current location"` non-fallback including `CAPTURE_GPS` mismatch banner round-trip.
- Added `frontend/scripts/test-watch-add-plot.mjs` and wired it into `frontend/package.json`.

## 2. Checks Run
- `.\.venv\Scripts\ruff.exe check backend`: **All checks passed!** (exit `0`).
- `$env:AUTH_MODE='test'; .\.venv\Scripts\pytest.exe backend/tests -q`: **139 passed in 191.97s (0:03:11)** (exit `0`).
- `pnpm --dir frontend lint`: **No ESLint warnings or errors** (exit `0`).
- `pnpm --dir frontend typecheck`: **`$ tsc --noEmit`** (exit `0`).
- `pnpm --dir frontend test`: **`tests 63, suites 0, pass 63, fail 0`** (exit `0`).
- `pnpm --dir frontend build`: **`Compiled successfully in 87s`, `Generating static pages (14/14)`** (exit `0`).
- Hygiene: `git ls-files backend/data` returns only `['backend/data/README.md']`; repo hygiene check returned `HYGIENE_OK` (zero long dashes `U+2013`/`U+2014`, zero emoji, zero hardcoded brand/assistant literals outside `frontend/src/config/brand.ts` and `backend/app/core/config.py`, zero forbidden event words, zero edits to protected files).
- Browser QA (`http://localhost:3010/watch` at `1440x900` and `390x844`):
  - HTTP `200 OK`, zero console/hydration errors, zero horizontal overflow at both viewports.
  - Unauthenticated Firebase Sign-In gate rendered cleanly on `/watch` (per established precedent in `docs/handover/2026-12-10-64-live-smoke-hotfix.md` line 46; no auth bypass attempted).

## 3. Review Outcome
- **Round 1 (read-only blind review):** `FAIL` (3 `must_fix`, 11 `should_fix`) - resolved tier clamping in `add_plot`, `CAPTURE_GPS` continuation guard + banner + None-safe label, EXIF pin/`CENTER_MAP` dedupe, `villageUserTypedRef`, stale warning clearing, live refs in `CAPTURE_GPS`, finite non-negative A-R-P, rejected permit highlight, supplier row tier clamp, empty-field Watch drawer fallback, and attached both `1440x900` and `390x844` screenshots.
- **Round 2 (read-only blind review):** `FAIL` (2 `must_fix`, 4 `should_fix`) - resolved both deterministic `Tier 3` clamps in `backend/app/services/atlas_tools.py` (`fill_add_plot_form` and `add_plot`), `.value is not None` fallback check, `in_sri_lanka` prompt check, safety-net `proposed_pin` check, `openAddPlotMode` live refs, and `resetFields()` ref reset.
- **Final Verification (read-only blind review):** **`PASS` (`0 must_fix`, `8 non-blocking should_fix`)** confirming all 5 Issue #67 requirements, security, privacy, tenant isolation, and hygiene pass.

## 4. Auto-Decided, Pending Review
- Kept the pre-existing `handleUseGps()` unavailable-geolocation branch in `frontend/src/components/watch/AddPlotPanel.tsx` untouched to keep the diff scoped to Issue #67.
- Used non-named capturing groups in `frontend/src/lib/watchAddPlot.ts` to match the repository's TypeScript target without widening `tsconfig`.
- Deduplicated simultaneous `PROPOSE_PIN` and `FILL_ADD_PLOT_FORM.proposed_pin` actions on the frontend with `pinAppliedInBatch`.
- Decoupled `RamOnlyMultiPartParser.on_headers_finished` in `backend/app/api/ram_multipart.py` from Starlette's private `_charset` and `_user_safe_decode` using UTF-8 with `latin-1` fallback for compatibility with Starlette `1.11.2+` (keeping the `CVE-2026-155725` security fix instead of pinning an older version).

## 5. Proposed Spec / FRD Changes
- None required (`AGENTS.md`, `docs/FRD.md`, and `docs/product-decisions.md` were not modified).

## 6. Exact Next Step
- Follow-up cleanup ticket (optional) for the non-blocking `should_fix` notes from the final blind review: live-ref guard before `setAddPlotDraft` when a group is locked, replacing the pre-existing unavailable-geolocation fallback pin in `AddPlotPanel.tsx`, updating the Tier 2 dropdown label to `"Deed or permit only"`, checking `form_state.get("legality_tier") == 1` in `add_plot`, and adding `(0, 0)` null-island rejection to the `PROPOSE_PIN` branch in `atlas_policy.py`.
