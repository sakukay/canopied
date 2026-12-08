# Handover: 2026-12-08 - Issue #30 (`fix/30-atlas-voice-and-composer`)

## Done
- **Dedicated RAM-Only Voice Transcription & Conversational Policy (`backend/app/services/ai_gateway.py`, `backend/app/services/atlas_agent.py`, `backend/app/domain/atlas_policy.py`):**
  - Separated `attachment_kind == "audio"` from `"document"` in `AtlasAgentService` so audio notes never route through deed OCR (`parse_attached_document`).
  - Added `AIGateway.transcribe_audio(raw_bytes, mime_type, language)` strictly in `io.BytesIO` RAM (wiped in `finally:`, PII-masked via `redact_pii_in_text`, 20 s timeout cap, fair quota accounting only after successful upstream calls, supporting `audio/webm`, `audio/mp4`, and `audio/wav`).
  - Returned `transcript: str | None` on `AtlasAssistResponse` and merged transcribed speech into `clean_msg` before enforcing all 3 server-side hard blocks, off-topic/greeting checks, ADK tools, KB citations, and reply generation.
  - Added `is_greeting_or_support_request` and `is_contextual_followup_request` while strictly rejecting off-topic subjects and removing bare `"help"` from `fix_kws` so greetings like `"Hi, I need support"` receive a grounded, structured trilingual support reply rather than an unsolicited deed/Fix Card error.
- **Bounded Multi-Turn History (`backend/app/api/v1/atlas.py`, `backend/app/services/atlas_agent.py`, `backend/app/services/ai_gateway.py`):**
  - Added `AtlasHistoryTurn` validation on JSON `history` and `_parse_history_json` validation on multipart `history_json` (validating up to 20 turns, bounding prompt context to the last `<= 6` turns at `<= 500` chars, PII-masked via `redact_pii_in_text`, delimited inside `<<<UNTRUSTED_USER_INPUT>>>`).
- **Clean FTS5 Citation Snippets (`backend/app/db/kb_fts.py`):**
  - Removed raw `[` and `]` FTS5 snippet highlight wrappers in `KnowledgeBaseStore.search()` so regulatory excerpts render as clean natural prose.
- **Embedded Multi-Turn Chat UI & Multi-Input Composer (`frontend/src/lib/atlasFormatting.ts`, `frontend/src/components/ui/FormattedReplyText.tsx`, `frontend/src/components/ui/AtlasMessageThread.tsx`, `frontend/src/components/ui/AtlasComposer.tsx`, `AtlasSpeakSnapBar.tsx`, `AssistantInspectorRail.tsx`, `SupplyWatchClient.tsx`, `frontend/src/app/globals.css`, `frontend/messages/{en,si,ta}.json`):**
  - Upgraded both Tab 1 (`/check` embedded action bar) and Tab 2 (`/watch` docked right rail / mobile bottom sheet) to preserve multi-turn conversation history with **`New chat`** reset, `"You said: ..."` voice transcript display, safe React structured reply formatting (`FormattedReplyText`, zero `dangerouslySetInnerHTML`), animated thinking ring (`prefers-reduced-motion` compliant), and expandable per-turn `See how {assistant} checked this` traces.
  - Built pinned bottom `AtlasComposer` with auto-growing multiline `<textarea>` (`Enter` send, `Shift+Enter` newline), HTML5 drag-and-drop, clipboard paste, removable attachment pills (`filename` + size), inline **Take photo** / **Choose file / Gallery** buttons (zero `capture=` attributes, `>=48px` tap targets), and **Web Speech API** live dictation (`en-US`, `si-LK`, `ta-LK`) with automatic RAM-only `MediaRecorder` fallback.
- **Automated Tests (`backend/tests/test_atlas_assistant.py`, `backend/tests/test_kb_fts.py`, `frontend/scripts/test-atlas-chat.mjs`):**
  - Added backend tests covering RAM-only audio transcription across `audio/webm`, `audio/mp4`, and `audio/wav`, `"Hi, I need support"`, spoken hard blocks, offline voice degradation, bracket-free FTS5 snippets, and bounded PII-masked multi-turn history across JSON and multipart requests.
  - Added frontend unit and hygiene tests covering `parseReplyBlocks` XSS safety, `buildAtlasHistoryPayload`, `validateComposerAttachment`, `getSpeechRecognitionLang`, trilingual `atlas` key parity, zero `dangerouslySetInnerHTML`, zero long dashes, and zero hardcoded brand/assistant strings.

## Checks Run
- `.\.venv\Scripts\ruff.exe check backend scripts`: `All checks passed!` (exit 0).
- `$env:AUTH_MODE='test'; .\.venv\Scripts\pytest.exe backend/tests -q`: **103 passed in 239.93s** (exit 0).
- `pnpm --dir frontend test`: **20 passed, 0 failed** (`test-next-config-and-sw.mjs`, `test-camera-capture.mjs`, `test-atlas-chat.mjs`).
- `pnpm --dir frontend lint`: `No ESLint warnings or errors` (exit 0).
- `pnpm --dir frontend typecheck`: `tsc --noEmit` exit 0.
- `pnpm --dir frontend build`: `Compiled successfully`, `Generating static pages (7/7)`.
- Repo & copy hygiene: `git ls-files backend/data` returned `backend/data/README.md` only; copy hygiene scan returned `HYGIENE_OK 45`.
- Browser verification (`browser` subagent, `Model: "flash"`, `next start -p 3010` + `uvicorn 127.0.0.1:8000` with `AUTH_MODE=test`):
  - `/check` (`390x844` & `1440x900`): `0` console errors, `0` page horizontal overflow, all composer/action buttons `>=48px`, `0` `capture=` attributes, Turn 1 (`"Hi, I need support"`) + Turn 2 (`"When do I need a polygon instead of 1 GPS point?"`) persisted in `role="log"`, structured `<strong>`/`<ul>`/`<li>` rendering, clean bracket-free citations, expandable trace, attachment pill add/remove (`test-deed.png`), and `New chat` reset verified. Follow-up wrap polish applied in `AtlasMessageThread.tsx` (`overflow-x-hidden` + `break-all` on trace tool label) and verified with full frontend test/lint/typecheck/build.
  - `/watch` (`390x844` & `1440x900`): HTTP `200`, `0` horizontal overflow, `0` console errors.

## Review Outcome
- Parallel blind review (`review_gate.py`):
  - **Round 1:** **PASS** (`0 must_fix` across Code & FRD and Security & Privacy reviewers).
  - Applied all reviewer `should_fix` refinements (`48px` tap targets on attachment-pill dismiss and Watch rail controls, `MediaRecorder` handler clearing on unmount in `AtlasComposer.tsx`, `/watch` voice draft forwarding in `SupplyWatchClient.tsx`, and full-array `history_json` turn validation in `atlas.py`) and re-ran full backend and frontend suites cleanly.

## Auto-Decided, Pending Review
- **Auto-decided, pending review (1 - Issue #30):** Executed audio transcription (`AIGateway.transcribe_audio`) as a pre-guardrail RAM-only step inside `AtlasAgentService.assist()` (emitting a level-1 `transcribe_audio` `TraceStep` in `tool_trace` and returning `transcript` on `AtlasAssistResponse`) so `ALLOWED_ATLAS_TOOLS` stays locked at the exact 8 ADK tools while transcribed speech flows through all 3 server hard blocks.
- **Auto-decided, pending review (2 - Issue #30):** Bound `history` to the last 6 non-empty turns (`<= 500` chars each, PII-masked) inside `<<<UNTRUSTED_USER_INPUT>>>`, and used browser `SpeechRecognition`/`webkitSpeechRecognition` (`en-US`, `si-LK`, `ta-LK`) with automatic RAM-only `MediaRecorder` upload fallback (`audio/webm`, `audio/mp4`, `audio/wav`).

## Proposed Spec / FRD Changes
- None.

## Exact Next Step
- Review pending auto-decisions from Issues `#29` and `#30`, verify live Firebase/Cloud Run deployment, and run `.agents/skills/pre-public-audit/SKILL.md` ahead of the Thu 10 Dec 2026 12:00 PM Feature Freeze.
