---
name: blind-review
description: >-
  Project-specific read-only code, FRD alignment, security, privacy, and
  performance review rubric for Canopied slices. Use when reviewing a feature
  branch diff before opening or merging a pull request into develop.
---

# Blind Read-Only Review Rubric

A slice is NOT complete until a strictly **read-only** reviewer (who has not seen the builder's reasoning) inspects the diff, full surrounding files, FRD acceptance criteria, and exact Done Gate outputs.

## Required Inputs (Missing Input = Automatic `must_fix`)
1. Git diff (and full files where diff lacks context)
2. Relevant `docs/FRD.md` §4.4 acceptance criteria + `docs/product-decisions.md`
3. Verbatim output of all Done Gate checks (`ruff`, `pytest`, `pnpm lint/typecheck/build`, `git ls-files backend/data`)
4. Browser verification screenshots (`390x844` and `1440x900`) whenever UI files changed

## Project-Specific Mandatory Checks

### 1. FRD Alignment & Determinism
- Every required behavior and edge case in `docs/FRD.md` §4.4 is implemented with real tests (no stubs, dead code, commented-out blocks, or placeholder `TODO`s).
- Python deterministically owns ALL geometry (`EPSG:4326`, 6 decimals, `>=0.1 ha`, `>4 ha` polygon, blank-point 4 ha trap), `A-R-P` math, HDX/WDPA `STRtree` checks, RRISL 3-zone yield math, and all **8 cases of the Verdict Decision Table**.
- Gemini / LLM calls NEVER compute compliance math or alter/soften a RED or AMBER verdict.

### 2. Security, Privacy & Multi-Tenant Isolation (Always Blocks Merge)
- Every `/api/v1/workspace/*` route verifies Firebase JWT (`firebase-admin` in firebase mode) and checks `tenant_uid` ownership server-side.
- Automated cross-tenant isolation test (`Tenant B` blocked from `Tenant A`) exists and is extended for every new or modified workspace route or Firestore collection.
- `firestore.rules` denies direct client writes to compliance collections and restricts reads to `request.auth.uid == tenant_uid`.
- Signed `APPROVED` batches are immutable; `POST /workspace/reset` clears ONLY unsigned `DRAFT` / demo data.
- Deed, permit, and field/drone photos are processed strictly in RAM (`io.BytesIO`, discarded in `finally:`) and NEVER written to disk, Firestore, SQLite, or logs.
- 9-digit and 12-digit Sri Lankan NICs + phone numbers are masked before any response or log (with unit test proof).
- `Atlas` tools enforce all 3 hard-blocked boundaries server-side (cannot invent GPS, soften verdicts, or trigger sign-off/export).
- Rate limits and `DAILY_GEMINI_CAP` are backed by Firestore (not process RAM), and failed upstream AI calls do not increment user hourly counters.

### 3. Copy, Branding & Repo Hygiene
- Zero hardcoded `"Canopied"` or `"Atlas"` outside `frontend/src/config/brand.ts` and `backend/app/core/config.py`.
- Zero long dashes (`U+2013`, `U+2014`) and zero emoji in `frontend/src` or `frontend/messages`.
- `git ls-files backend/data` contains ONLY `README.md`/`.gitkeep` (WDPA licence safety).
- Zero secrets in code/browser/logs; zero AI attribution or forbidden event names; zero edits to `AGENTS.md`, `docs/FRD.md`, or `docs/product-decisions.md`.

### 4. Performance & Modularity
- Layer boundaries respected (`src/lib/`, `app/domain/`, single `ai_gateway.py` & `satellite_gateway.py`).
- Heavy frontend modules (`Leaflet`, `Leaflet-Geoman`, export helpers) dynamically loaded (`ssr: false`).
- Multi-plot GEE checks run async with bounded concurrency (semaphore <= 5) and strict per-call timeouts (Gemini 20s, GEE 15s) + calm fallbacks.
- Paginated lists, zero N+1 queries, minimal justified pinned dependencies.

## Output Schema & Verdict Rules
Return structured JSON:
- `must_fix`: array of `{ location, issue, fix }`
- `should_fix`: array of strings
- `note`: array of strings
- `verdict`: `"PASS"` only if `must_fix` is empty; otherwise `"FAIL"`.

Cite exact file paths and line numbers for every finding. Cap fix loops at **2 rounds**.
