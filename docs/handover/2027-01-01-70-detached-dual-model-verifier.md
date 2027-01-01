# Slice Handover: Issue #70 - Detached Env-Gated Dual-Model Document Cross-Verifier and Extraction Fallback

- **Date:** 2027-01-01
- **Issue:** `#70`
- **Branch:** `feat/70-detached-dual-model-verifier`
- **Target:** `develop` (`Closes #70`)

## 1. Done

### 1.1 Optional Env-Gated Configuration
- Added 4 optional settings to `Settings` in `backend/app/core/config.py`: `external_ai_gateway_url` (`""`), `external_ai_gateway_key` (`SecretStr | None = None`), `secondary_verifier_model` (`""`), and `external_ai_timeout_seconds` (`8.0`).
- Documented `EXTERNAL_AI_GATEWAY_URL`, `EXTERNAL_AI_GATEWAY_KEY`, `SECONDARY_VERIFIER_MODEL`, and `EXTERNAL_AI_TIMEOUT_SECONDS` in `.env.example` with blank/default values only (no real keys, vendor URLs, or model slugs).

### 1.2 Standalone Detached Verifier Module (`backend/app/services/external_ai_verifier.py`)
- Isolated all external chat-completions HTTP calls, defensive JSON parsing, PII redaction, and deterministic critical-field diff helpers in one removable module using already-installed `httpx` (zero new dependencies in `backend/requirements.txt`).
- Enforced strict `is_enabled` guard (active only when URL, API key, and secondary model are all non-empty and URL starts with `http://` or `https://`).
- Enforced RAM-only handling for `image/jpeg`, `image/png`, and `image/webp` (`io.BytesIO` wiped and closed in `finally:`, `data_uri` and `payload` cleared in `finally:`), strict `asyncio.wait_for` timeout, secret redaction in error logs, `language` allow-listing (`en`, `si`, `ta`), and immediate NIC/phone masking via `app.domain.pii`.
- Implemented pure deterministic `reconcile_critical_fields(primary_fields, secondary_fields)` comparing the 4 legally critical compliance groups (`permit_number`, `replanting_year`, `acres`/`roods`/`perches`, and `district`/`gn_division`) only when both sides provide a non-empty normalized value.

### 1.3 Minimal Optional Hook in `ai_gateway.py` and `atlas_tools.py`
- Added backward-compatible optional fields (`cross_check_status`, `cross_check_mismatches`, `cross_check_note`) to `DocumentIntakeResult` and `MultimodalIntakeResult` in `backend/app/services/ai_gateway.py`.
- Added `_build_document_intake_from_parsed`, `_infer_fallback_attachment_kind`, `_build_fallback_multimodal_json`, and `_merge_secondary_multimodal_results` helpers to run deterministic A-R-P math, 7-part RDD permit validation, legality tier inference, and PII masking identically on primary and fallback results.
- Ran secondary verification in parallel with primary extraction via `asyncio.gather(..., return_exceptions=True)`:
  - Primary + secondary success -> deterministic diff (`matched` or `discrepancy`; mismatches forced to `needs_review=True` and added to `low_confidence_fields`).
  - Primary error/timeout/rate-limit (or unconfigured primary client) + secondary success -> clean fallback (`cross_check_status="fallback_used"`, `model_used=None`) without burning the primary daily quota counter.
  - Secondary error/timeout/HTTP 402/500/invalid JSON -> silently ignored, returning primary result cleanly with `cross_check_status=None`.
  - Non-`Exception` `BaseException` (`asyncio.CancelledError`, `KeyboardInterrupt`, `SystemExit`) propagated cleanly from both primary and secondary tasks.
- Forwarded `cross_check_status`, `cross_check_mismatches`, and `cross_check_note` through `read_attachments`, `_summarize_attachment_reading`, and `fill_add_plot_form` in `backend/app/services/atlas_tools.py`.

### 1.4 Minimal Vendor-Neutral Frontend Display and i18n
- Added `CrossCheckStatus` and optional `cross_check_*` fields to `DocumentIntakeResult` in `frontend/src/lib/api.ts`.
- Added clean EN/SI/TA strings (`check.crossCheckMatched`, `check.crossCheckDiscrepancy`, `check.crossCheckFallback`) in `frontend/messages/{en,si,ta}.json` with zero emoji, zero long dashes, and zero vendor/model names.
- Rendered the subtle status line conditionally in `frontend/src/components/check/DeedUploadCard.tsx` and `frontend/src/components/watch/AddPlotPanel.tsx` (completely hidden when `cross_check_status` is `null`/undefined), propagating `cross_check_status` and `cross_check_mismatches` labels in `frontend/src/lib/watchAddPlot.ts`.

### 1.5 Tests
- Added `backend/tests/test_external_ai_verifier.py` covering disabled no-op mode, `reconcile_critical_fields` normalization and partial presence, concurrent parallel match with zero temp files, field discrepancy forcing `needs_review=True` and `low_confidence_fields`, primary failure fallback with A-R-P math + PII masking + GN centroid + no daily cap burn, secondary timeout/402/500/bad JSON graceful ignore + secret redaction, NIC/phone masking across 9/12-digit NIC and local/+94 phones, multimodal cross-check and fallback, and permit-only multimodal fallback inferring Tier 2 (not Tier 1).
- Added Issue #70 frontend test in `frontend/scripts/test-watch-add-plot.mjs` verifying `cross_check_status` / `cross_check_mismatches` propagation and EN/SI/TA dictionary hygiene.

## 2. Checks Run
- `.\.venv\Scripts\ruff.exe check backend`: **All checks passed!** (exit `0`).
- `$env:AUTH_MODE='test'; .\.venv\Scripts\pytest.exe backend/tests -q`: **151 passed in 412.85s (0:06:52)** (exit `0`).
- `pnpm --dir frontend lint`: **No ESLint warnings or errors** (exit `0`).
- `pnpm --dir frontend typecheck`: **`$ tsc --noEmit`** (exit `0`).
- `pnpm --dir frontend test`: **`tests 64, suites 0, pass 64, fail 0, duration_ms 16345.8435`** (exit `0`).
- `pnpm --dir frontend build`: **`Compiled successfully in 73s`, `Generating static pages (14/14)`** (exit `0`).
- Hygiene: `git ls-files backend/data` returns only `backend/data/README.md`; zero edits to protected files (`AGENTS.md`, `docs/FRD.md`, `docs/product-decisions.md`, `.agents/hooks`, `.githooks`); hygiene script returned **`HYGIENE_OK`** (zero long dashes `U+2013`/`U+2014`, zero emoji, zero hardcoded brand names outside `brand.ts`/`config.py`, zero vendor/provider/model names in changed/new files).
- Browser QA (`http://localhost:3010/check` at `1440x900` and `390x844`):
  - HTTP `200`, zero console/hydration errors, zero horizontal overflow at both viewports, and Step 2 `DeedUploadCard` renders cleanly with no stray cross-check banner when disabled.
  - Host-verified desktop `1440x900` screenshot: `final_step_20.png`.
  - Host-verified mobile `390x844` screenshot: `final_step_12.png`.

## 3. Review Outcome
- **Round 1 (read-only blind review):** `FAIL` (1 `must_fix`: hardcoded `"kind": "deed"` on multimodal fallback could over-promote permit-only images to Tier 1; 5 `should_fix`). Fixed via `_infer_fallback_attachment_kind` / `_build_fallback_multimodal_json` + Tier 2 regression test, primary non-`Exception` `BaseException` propagation, `ram_payload` cleanup, `language` allow-listing, mismatch field labels in `AddPlotPanel`, and pre-validation docstring note.
- **Round 2 (read-only blind review):** `FAIL` (1 `must_fix`: missing desktop `1440x900` screenshot path alongside mobile `390x844`; 3 `should_fix`). Captured and verified desktop `1440x900` screenshot, removed two dead `ram_payload` assignments in `transcribe_audio` and `inspect_field_photo` `finally:` blocks, and propagated non-`Exception` `BaseException` from secondary `asyncio.gather` outcomes.
- **Final Verification (read-only blind review):** **`PASS` (`0 must_fix`, `3 non-blocking should_fix`)** confirming all Issue #70 controls, security, privacy, determinism, hygiene, and both `1440x900` and `390x844` screenshots pass.

## 4. Auto-Decided, Pending Review
- Shared the existing `daily_gemini_cap` gate before triggering external fallback when the primary client is unconfigured, without incrementing the primary daily counter on primary failure.
- Reused `getMessages("en").check` inside `AddPlotPanel.tsx` to match the existing English-only `/watch` tab without widening component props.
- Capped secondary parallel verification on multimodal attachment turns to at most 2 image files per turn to bound external latency and request volume.

## 5. Proposed Spec / FRD Changes
- None required (`AGENTS.md`, `docs/FRD.md`, and `docs/product-decisions.md` were not modified).

## 6. Exact Next Step
- Human review and merge of the PR targeting `develop` (`Closes #70`) once GitHub Actions CI is green. Optional follow-ups from final review notes: pass active locale into `AddPlotPanel.tsx` when `/watch` gains i18n, echo `cross_check_mismatches` inline on `DeedUploadCard.tsx`, and add a debug log line when the unconfigured-primary external fallback returns `None`.
