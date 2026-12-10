# Slice Handover: Issue #64 - Live Smoke Hotfix

- **Date:** 2026-12-10
- **Issue:** `#64`
- **Branch:** `fix/64-live-smoke-hotfix`
- **Target:** `develop` (`Closes #64`)

## 1. Done

### 1.1 Prevent Sinhala/Tamil Output Truncation
- Raised `max_output_tokens` from `900` to `4096` in `GenerateContentConfig` inside `backend/app/services/atlas_agent.py` so model reasoning, Sinhala/Tamil scripts, and trailing `SUGGESTIONS:` chips do not truncate mid-word.

### 1.2 Preserve Conversation Language on Empty-Message Turns
- Added `_infer_language_from_history` in `backend/app/services/atlas_agent.py` to infer `si`, `ta`, or `en` from the most recent unambiguous turn in sanitized conversation history (skipping synthetic attachment placeholders) whenever a turn arrives with an empty `message` (automatic `action_results` GPS continuations, photo/file-only uploads, or Yes/No confirmation button clicks).
- Updated `frontend/src/components/shell/AssistantPanel.tsx` to track `conversationLangRef`, forward the active conversation's detected `res.language` across empty-message turns (`action_results` loops, file-only sends, and confirmation clicks) and `speakReply`, and reset on `New chat`.

### 1.3 Remove Duplicate Pencil Icon Inside `"Your groups"` Dropdown
- Removed `.gitem-row` and the duplicate per-row `.gitem-edit` pencil button inside the `"Your groups"` switcher dropdown in `frontend/src/components/watch/ForestWatchClient.tsx` and cleaned up the unused CSS rules in `frontend/src/styles/watch.css`, keeping `#renameGroupInline` next to the active group title and `Rename` in the `...` menu.

### 1.4 Keep `"Your plot assistant"` Single-Line in `.at-head`
- Tightened `.at-head` spacing, padding, and single-line truncation in `frontend/src/styles/app.css`, sizing `.at-head .icon-btn.sm` to `36px` on fine-pointer desktop while preserving `>=40px` under `@media (pointer:coarse)`.

### 1.5 Clear `matched_plots` on 0-Hit Reserve Searches
- Added `zero_hit_reserve_search` on `_AtlasRunContext` in `backend/app/services/atlas_agent.py` and `_summarize_group_nearest_reserves` in `backend/app/services/atlas_tools.py`.
- When `find_plots(reserve_name=...)` or `filter_plots(reserve_name=...)` matches `0` plots, `run_ctx.matched_plots` is explicitly cleared to `[]`, `nearest_reserves_in_group` (PII-redacted) is returned, and `get_group_overview()` in the same turn is prevented from overwriting `run_ctx.matched_plots` with unrelated flagged plots.

### 1.6 Prevent Satellite Badge Overlap on Dark Fallback Tiles
- Updated `renderSatelliteFigure` in `frontend/src/components/watch/PlotDetailPanel.tsx` and added `.sat-is-fallback` / `.sat-fallback` rules in `frontend/src/styles/watch.css` so `"2020"` / `"Today"` badges and the bottom clearing chip sit cleanly below centered fallback text and clear of the top-right zoom button.

### 1.7 Top-Align 2-Column Step 2 Form Fields
- Added `align-items: start` on `.row2` and `align-content: start` on `.row2 > .field` in `frontend/src/styles/check.css`, plus `items-start` on the Step 2 `District on the deed` / `Village / GN division` row in `frontend/src/components/check/PlotCheckClient.tsx`.

### 1.8 Regression Tests
- Added `test_issue64_llm_max_output_tokens_at_least_4096`, `test_issue64_empty_message_preserves_sinhala_on_action_results_and_photo_turns`, and `test_issue64_zero_hit_reserve_search_clears_matched_plots_and_blocks_overview_overwrite` in `backend/tests/test_atlas_agent_llm.py`.

## 2. Checks Run
- `.\.venv\Scripts\ruff.exe check backend`: **All checks passed** (exit `0`).
- `$env:AUTH_MODE="test"; .\.venv\Scripts\pytest.exe backend/tests -q`: **132 passed, 0 failed** in `258.11s` (exit `0`).
- `pnpm --dir frontend lint`: **No ESLint warnings or errors** (exit `0`).
- `pnpm --dir frontend typecheck`: **`tsc --noEmit` passed** (exit `0`).
- `pnpm --dir frontend test`: **60 passed, 0 failed** in `9.69s` (exit `0`).
- `pnpm --dir frontend build`: **Compiled cleanly**, 14/14 static pages (exit `0`).
- Hygiene: `git ls-files backend/data` returns only `backend/data/README.md`; zero long dashes (`U+2013`/`U+2014`), zero emoji, zero hardcoded brand/assistant string literals outside `frontend/src/config/brand.ts`; zero protected files modified.
- Browser QA (`http://localhost:3010` at `1440x900` and `390x844`):
  - `/check` (`1440x900` & `390x844`): zero JS runtime/hydration errors, zero horizontal overflow, `.at-head .sub` (`"Your plot assistant"`) measured `height: 15px` single-line, `36x36` desktop icon buttons, Step 2 `.row2` columns top-aligned at `y: 384.05px`.
  - `/watch` (`1440x900` & `390x844`): HTTP `200`, zero console errors, zero horizontal overflow (unauthenticated sign-in gate rendered cleanly).

## 3. Review Outcome
- **Round 1 (`review_gate.py`):** Security & Privacy Reviewer returned `PASS`; Code & FRD Reviewer requested screenshots covering both `1440x900` and `390x844` on `/check` and `/watch`.
- **Round 2 (`review_gate.py`):** **`PASS` (`0 must_fix`, `0 should_fix`)** across both Code & FRD Reviewer and Security & Privacy Reviewer.

## 4. Auto-Decided, Pending Review
- Updated two obsolete assertions in `frontend/scripts/test-qa-round2.mjs` (`!includes("gitem-row")`) so the Issue #52 check aligns with Fix 3 removing the duplicate per-row pencil inside `"Your groups"`.
- Applied the same 0-hit reserve safeguard (`matched_plots = []`, `zero_hit_reserve_search = True`, `nearest_reserves_in_group`) in `filter_plots(reserve_name=...)` alongside `find_plots(reserve_name=...)` for consistent behavior across both plot search tools.
- Scoped backend history-based language inference (`_infer_language_from_history`) strictly to empty-message turns so non-empty user turns preserve existing dialect and UI-language rules.

## 5. Proposed Spec / FRD Changes
- None required (`AGENTS.md`, `docs/FRD.md`, and `docs/product-decisions.md` were not modified).

## 6. Exact Next Step
- Run `.agents/skills/pre-public-audit/SKILL.md` and perform live verification on the preview deployment ahead of repository public release.
