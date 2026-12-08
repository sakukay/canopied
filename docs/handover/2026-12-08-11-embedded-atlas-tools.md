# Handover: 2026-12-08 - Issue #11 (`feat/11-embedded-atlas-tools`)

## Done
- **Deterministic Assistant Policy & Guardrails (`backend/app/domain/atlas_policy.py`):**
  - Defined `ALLOWED_ATLAS_TOOLS` (8 tools), `HARD_BLOCKED_ACTIONS` (3 hard blocks), `ALLOWED_UI_ACTION_TYPES`, and `FORBIDDEN_FORM_KEYS`.
  - Implemented `check_hard_blocked_request` (`BLOCK_GPS_INVENTION`, `BLOCK_VERDICT_SOFTENING`, `BLOCK_SIGNOFF_EXPORT`), `check_off_topic_request`, `detect_input_dialect` (`en`/`si`/`ta`/`singlish`/`tanglish`), `extract_deterministic_form_hints` (permit regex, A-R-P, districts, Tier 3 family-land cues), `sanitize_reply_text`, and `sanitize_ui_actions`.
- **Centralized Assistant Gateway & 8 Google ADK Tools (`backend/app/services/ai_gateway.py`, `backend/app/services/atlas_agent.py`, `backend/app/api/v1/atlas.py`, `backend/app/main.py`):**
  - Added `AIGateway.generate_atlas_reply` reading `GEMINI_ATLAS_MODEL` from `.env` with `<<<UNTRUSTED_USER_INPUT>>>` prompt-injection delimiting and deterministic fallback.
  - Built `AtlasAgentService` registering all 8 `google.adk.tools.FunctionTool` definitions (`parse_attached_document`, `fill_plot_form`, `center_map_on_gn`, `run_plot_audit`, `run_watchdog_sweep`, `filter_workspace_view`, `generate_fix_card`, `search_eudr_knowledge_base`) inside an ADK `BaseAgent` + `Runner` session.
  - Implemented `POST /api/v1/atlas/assist` supporting JSON and RAM-only `multipart/form-data` (image, PDF, audio voice notes), Firebase JWT verification on `active_tab="watch"`, upfront tenant `batch_id` ownership verification, distributed `15/hr` IP rate limit, and `DAILY_GEMINI_CAP` handling.
- **Tab 1 & Tab 2 Embedded Assistant UI (`frontend/src/lib/api.ts`, `frontend/messages/{en,si,ta}.json`, `frontend/src/components/check/AtlasSpeakSnapBar.tsx`, `frontend/src/components/check/PlotCheckClient.tsx`, `frontend/src/components/watch/AssistantInspectorRail.tsx`, `frontend/src/components/watch/SupplyWatchClient.tsx`):**
  - Added `assistWithAtlas` client and trilingual `atlas.*` copy in `en.json`, `si.json`, and `ta.json`.
  - Replaced the static `/check` quick-start strip with the embedded `AtlasSpeakSnapBar` (text query, `MediaRecorder` RAM-only `Speak` voice button, `Snap deed or permit`, `Map & paper help`, 3 starter chips, inline cited reply, Form `RC123` / Fix Card summary, and expandable trace).
  - Wired `/watch` Map Command Bar and `Ask {assistant}` table buttons to live `/api/v1/atlas/assist`, updating `FILTER_VIEW` / `RUN_WATCHDOG` UI state and rendering live SQLite FTS5 citations and expandable tool traces inside `AssistantInspectorRail` (zero floating corner chatbot bubble).
- **Queued Issue #10 Cleanups (`workspace.py`, `batch.py`, `batch_audit_service.py`, `SupplyWatchClient.tsx`, `PlotInspectionModal.tsx`):**
  - Added 4-digit `hs_code` Pydantic validators (`422`), `ImmutableBatchError` (`409`) handling in sign-off, hourly quota refund on `DuplicateIdempotencyKeyError`, intra-batch duplicate `plot_key` dry mass aggregation in `evaluate_batch_volume_and_ledger`, `asyncio.to_thread` + `KeyError` guard in `batch_audit_service.py`, post-polling `workspaceBatches` refresh in `SupplyWatchClient.tsx`, and inline `actionError` handling in `PlotInspectionModal.tsx`.
- **Tests (`backend/tests/test_atlas_assistant.py`):**
  - Verified all 8 `FunctionTool` registrations, Singlish/Tanglish/Sinhala-Unicode/Tamil flows, RAM-only audio intake + PII masking, GN centroid centering, `run_plot_audit`, all 3 server-enforced hard blocks + `FORBIDDEN_FORM_KEYS` stripping, off-topic refusal, Tab 2 `401` unauth & cross-tenant `404` isolation, `15/hr` rate limit & daily cap, and Issue #10 regressions.

## Checks Run
- `.\.venv\Scripts\ruff.exe check backend scripts`: `All checks passed!` (exit 0).
- `$env:AUTH_MODE='test'; .\.venv\Scripts\pytest.exe backend/tests -q`: **96 passed in 28.26s** (exit 0).
- `pnpm --dir frontend lint`, `pnpm --dir frontend typecheck`, `pnpm --dir frontend build`: all passed (`No ESLint warnings or errors`, `tsc --noEmit` exit 0, `7/7` static pages built).
- Hygiene: `git ls-files backend/data` returned only `backend/data/README.md`; frontend copy hygiene passed (`HYGIENE_OK`: zero long dashes, zero emoji, zero hardcoded brand/assistant names outside `brand.ts`).
- Browser QA (`http://localhost:3006` + local backend `http://127.0.0.1:8000`, both stopped after verification):
  - `/check` (`390x844`): width `375.2px <= 390px` before and after Singlish query (`mage idama sinhala deed ekak thiyenawa, pawule idama Kalutara 1A 2R 20P`), HTTP `200` `/api/v1/atlas/assist`, pre-filled `Kalutara` + `1A 2R 20P` tagged `Filled by Atlas. Please check.`, selected Tier 3 + Form `RC123`, rendered cited EUDR rules and expanded 3-step trace, all controls `>= 48px`, zero floating chatbot bubble, 0 console errors.
  - `/check?lang=si` & `/check?lang=ta` (`390x844`): clean Sinhala & Tamil scripts, zero `\ufffd`, width `375.2px <= 390px`, 0 console errors.
  - `/check` (`1440x900`): 2-column layout, width `1424.8px <= 1440px`, 0 console errors.
  - `/watch` (`1440x900` & `390x844`): Auth Gate daylight layout, width `1440px <= 1440px` & `375.2px <= 390px`, 0 console errors.

## Review Outcome
- Parallel blind review (`review_gate.py`, Round 1): **PASS** (`0 must_fix` across Code & FRD and Security & Privacy reviewers).
- Non-blocking `should_fix` notes queued for Issue #12 (`feat/12-benchmark-and-info-modal`):
  - Include `'legality_tier': plot.get('legality_tier')` in `_summarize_plot_for_response` (`atlas_agent.py`) so Tab 2 Fix Card generation reflects Tier 3 plots accurately.
  - Wrap `PlotPipelineRequest` construction inside `_tool_run_plot_audit` (`atlas_agent.py`) in `try/except ValidationError` for calm handling of malformed `screen_context`.
  - Expand `_SIGNOFF_EXPORT_PATTERNS` (`atlas_policy.py`) for direct `"Export TRACES GeoJSON..."` imperatives and Singlish/Tanglish noun-before-verb phrasing (`"batch approve karanna"`), and clear local `raw_bytes = b""` in `atlas.py`'s `finally:` block.
  - Merge `filledFields` when both `FILL_FORM` and `response.intake` are present in `PlotCheckClient.tsx`, and consider `min-h-[48px]` touch targets on `/watch` Map Command Bar & quick-query chips.

## Auto-Decided, Pending Review
- **1A (Issue #11 - Pending Review):** Added `AtlasSpeakSnapBar` at the top of `/check` (logged in `docs/design-deviations.md`) supporting text, RAM-only `MediaRecorder` audio, and 3 localized starter chips while preserving the existing `Snap deed or permit` and `Map & paper help` triggers.
- **2A (Issue #11 - Pending Review):** Configured `POST /api/v1/atlas/assist` so deterministic text-only queries (KB citations, GN centroid centering, workspace filter/watchdog, and hard-block enforcement) continue working via deterministic trilingual fallback when `DAILY_GEMINI_CAP` is reached, while media attachments (`file`/`audio`) enforce `DAILY_GEMINI_CAP` (`429`).

## Proposed Spec / FRD Changes
- None.

## Exact Next Step
- Start **Issue #12 (`feat/12-benchmark-and-info-modal`)**: Implement the automated 50-plot Sri Lankan ground-truth evaluation benchmark (`F-20`), `GET /api/v1/system/benchmark`, wire live benchmark metrics + PDPA 2022 notice into the `How it works & accuracy` modal, and address the queued Issue #11 `should_fix` items (`docs/MILESTONES.md`, Day 3 Wed 9 Dec 23:00 target).
