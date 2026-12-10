# Slice Handover: Issue #35 - Assistant Conversational Routing, Grounded Guidance, 422 Handling & Backend Polish

- **Date:** 2026-12-09
- **Issue:** `#35` (plus 2 backend polish items from `#38`)
- **Branch:** `fix/35-assistant-routing-and-polish`
- **Target:** `develop` (`Closes #35`)

## 1. Done

### 1.1 Conversational Routing & Preserved Hard Blocks (`backend/app/domain/atlas_policy.py`)
- Replaced the brittle default-deny keyword allow-list in `check_off_topic_request()` with default-allow routing guarded by an expanded deterministic off-topic blocklist (`_OFF_TOPIC_KEYWORDS` and `_OFF_TOPIC_PHRASES`), removing dead `is_contextual_followup_request()` and avoiding `"stock"` collisions with RRISL `"buffer stock"` queries.
- Expanded `_GREETING_SUPPORT_PHRASES`, `_GREETING_TOKENS`, `_SINGLISH_TERMS`, and `_TANGLISH_TERMS` so natural EN/SI/TA/Singlish/Tanglish support and app-help questions route cleanly to tools and the assistant model.
- Kept all 3 deterministic server-enforced hard blocks (`BLOCK_GPS_INVENTION`, `BLOCK_VERDICT_SOFTENING`, `BLOCK_SIGNOFF_EXPORT`) 100% intact ahead of off-topic checks.

### 1.2 Grounded App Workflow Guidance & Model-ID Warning (`backend/app/services/ai_gateway.py`)
- Added a concise, grounded App Workflow Guide to `AIGateway.generate_atlas_reply()` covering Plot Check (`/check`: GPS/village search/map draw/KML/GeoJSON, `<= 4.00 ha` pin vs `> 4.00 ha` polygon, Tier 1/2/3 papers and Form `RC123`, RAM-only deed/voice intake with PII masking, offline phone drafts, `.geojson`/printable summary) and Forest Watch (`/watch`: groups, uploads, Forest map + 3 km reserve buffers, Watchdog sweeps, Volume Checks with RRISL 3-zone yield caps / BOM % / HS `NAR` / annual ledger, human AMBER resolution, sign-off, and EU TRACES export), reading `app_name` and `assistant_name` strictly from `Settings`.
- Unified upstream model error logging via `_is_model_not_found_error()` and `_log_upstream_model_error()` across all AI gateway methods so `404/NOT_FOUND` model configuration errors emit clear, PII- and key-sanitized warnings.
- Kept `.env.example` unchanged per the Issue `#35` correction comment (confirmed live model IDs remain externally configured in `.env.example`).

### 1.3 Non-Bare Fallback Replies & 422 Validation (`backend/app/services/atlas_agent.py`, `backend/app/api/v1/atlas.py`)
- Added word-boundary `_is_workflow_or_help_question()`, trilingual `_build_workflow_guidance_reply()` (`en`/`si`/`ta`), and `_build_kb_summary_reply()` in `atlas_agent.py` so `_build_deterministic_reply()` always provides a plain-language explanation before appending `Cited references:` and never returns a bare citation-only line.
- Wrapped `AtlasAssistJsonRequest.model_validate(body_raw)` in `backend/app/api/v1/atlas.py` to catch `pydantic.ValidationError` and return a PII-masked HTTP `422` response with proper CORS headers instead of an unhandled `500`.

### 1.4 Follow-Up Backend Polish from Issue #38 (`backend/app/api/v1/workspace.py`, `backend/app/db/firestore_repo.py`)
- Removed the duplicate `PROCESSING` guard in `append_workspace_batch_plots`, tailored `409` `PROCESSING` detail messages per workspace action (`before renaming`, `before deleting`, `before adding plots`, `before updating customs details`, `before updating plot resolution`, `before signing off`), and narrowed the subsequent sign-off status guard to `== "FAILED"`.
- Updated `CloudFirestoreRepository.delete_batch()` to materialize `ref.collection("plots").stream(transaction=transaction)` reads inside the transaction before issuing `transaction.delete()` writes.

### 1.5 Tests
- Extended `backend/tests/test_atlas_assistant.py`, `backend/tests/test_batch_watch_export.py`, and `backend/tests/test_firestore_repo.py` covering EN/SI/TA/Singlish/Tanglish conversational queries, RRISL buffer stock & TRACES format KB fallbacks, off-topic refusals, all 3 hard blocks, HTTP `422` + CORS validation, custom brand/assistant `Settings` + `404` log sanitization, tailored `409` messages, and transactional `delete_batch` read-before-write ordering.

## 2. Checks Run (Done Gate)

- `.\.venv\Scripts\ruff.exe check backend` -> `All checks passed!` (exit `0`)
- `$env:AUTH_MODE="test"; .\.venv\Scripts\pytest.exe backend/tests -v` -> `108 passed in 41.18s` (exit `0`, including all 4 tests in `backend/tests/test_benchmark_50_plots.py`, 50/50 benchmark green)
- `git ls-files backend/data` -> `backend/data/README.md` only (exit `0`)
- Frontend checks -> Not applicable (zero frontend files modified)
- Hygiene -> `.env.example`, `AGENTS.md`, `docs/FRD.md`, and `docs/product-decisions.md` untouched; zero hardcoded brand/assistant strings, zero long dashes, zero emoji in changed backend code.

## 3. Blind Review Outcome

- **Verdict:** `PASS` (`0 must_fix` across both Code & FRD Reviewer and Security & Privacy Reviewer after Round 2 polish).
- Non-blocking advisory note from Round 2: strip emoji inside `AIGateway.generate_atlas_reply()` directly (currently stripped downstream by `sanitize_reply_text()` in `atlas_agent.py`) if direct gateway callers are added later.

## 4. Auto-Decided, Pending Review

- None. All changes implement the explicit acceptance criteria of Issue `#35` (with `.env.example` left unchanged per the issue correction comment) and the 2 backend polish items from Issue `#38`.

## 5. Proposed Spec / FRD Changes

- None.

## 6. Exact Next Step

- Spot-check authenticated `/watch` phone view after the next live preview deploy and run `.agents/skills/pre-public-audit/SKILL.md` on freeze day (Thu 10 Dec 2026, 12:00 PM) before flipping the repository public.
