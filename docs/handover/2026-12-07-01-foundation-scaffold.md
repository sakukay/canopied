# Handover: 2026-12-07 — Issue #1 (`feat/1-foundation-scaffold`)

## Done
- Seeded GitHub tracking on `sakukay/canopied`: 9 project labels, `Phase 1 (v1.0)` milestone, and all 12 vertical-slice GitHub Issues (`#1`–`#12`) from `docs/MILESTONES.md` with FRD §4.4 acceptance criteria.
- Scaffolded FastAPI backend (`pyproject.toml`, `backend/requirements.txt`, `backend/requirements-dev.txt`, `backend/app/`) with:
  - `backend/app/core/config.py`: `pydantic-settings` reading strictly from repo-root `.env`, ignoring `NEXT_PUBLIC_*` extras, and keeping AI model fields blank unless configured.
  - `backend/app/domain/rule_pack.py`: loader/validator for `backend/rule_packs/EUDR_SL_RUBBER_2026.json` (verifies 8 verdict cases).
  - `backend/app/core/auth.py`: bearer authentication dependency (`test-uid:<uid>` in `AUTH_MODE=test`, Firebase ID token verification in `AUTH_MODE=firebase`) and production guard blocking `AUTH_MODE=test`.
  - `backend/app/db/firestore_repo.py`: `FirestoreRepository`, `InMemoryFirestoreRepository`, and `CloudFirestoreRepository` enforcing `tenant_uid` isolation, per-tenant `idempotency_key`, `APPROVED` batch immutability, and draft-only `reset`.
  - `backend/app/api/v1/health.py` & `workspace.py`, `backend/app/main.py`: `/api/v1/health`, tenant-scoped `/api/v1/workspace/*` skeleton routes, strict CORS allow-list, and security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`).
- Scaffolded Next.js 15.5.29 App Router + TypeScript + Tailwind CSS v4 frontend (`frontend/`) with:
  - `frontend/next.config.ts`: reads repo-root `../.env` and exposes strictly `NEXT_PUBLIC_*` variables.
  - `frontend/src/config/brand.ts`: single source of truth for configurable app/assistant names and tagline.
  - `frontend/src/app/tokens.css` & `globals.css`: locked daylight-only Tailwind v4 `@theme` (`--color-*: initial`) matching `.agents/skills/ui-standards/SKILL.md`.
  - `frontend/src/app/{layout.tsx,page.tsx,check/page.tsx,watch/page.tsx}`, `frontend/src/lib/api.ts`, and initial `frontend/messages/{en,si,ta}.json`.

## Checks Run
- `ruff check backend`: passed (`All checks passed!`, 0 errors).
- `AUTH_MODE=test pytest backend/tests -v`: 18/18 passed (`test_config_and_health.py`, `test_firestore_repo.py`, `test_guard.py`).
- Live FastAPI boot smoke test (`uvicorn` -> `GET http://127.0.0.1:8000/api/v1/health`): HTTP 200 `{status: "ok", active_rule_pack: "EUDR_SL_RUBBER_2026", firestore_ok: true, ...}`.
- `pnpm --dir frontend lint`: passed (`No ESLint warnings or errors`).
- `pnpm --dir frontend typecheck`: passed (`tsc --noEmit`, exit 0).
- `pnpm --dir frontend build`: passed (Next.js 15.5.29, 6/6 static pages generated).
- Hygiene: `git ls-files backend/data` returned only `backend/data/README.md`; tracked-file & UI copy hygiene check passed.
- Browser verification (`390x844` and `1440x900` across `/`, `/check`, `/watch`): 0 console/page errors, 0 failed requests, 0 horizontal overflow, daylight tokens and Lucide SVG icons verified.

## Review Outcome
- Parallel blind review (`review_gate.py`, Round 1): **PASS** (`0 must_fix` across Code/FRD and Security/Privacy reviewers).
- Non-blocking `should_fix` items queued for Issues #9/#10:
  1. Protect `status`, `signed_by_name`, `signed_at`, and `dossier_sha256` inside `create_batch`/`update_batch` and wrap `CloudFirestoreRepository.approve_batch`/`update_batch`/`upsert_plot` in `@gcf.transactional` (target: Issue #9/#10).
  2. Invoke `validate_runtime_security()` eagerly in `create_app()` and also disallow `AUTH_MODE=test` when `ENVIRONMENT=staging` (target: Issue #9).

## Auto-Decided, Pending Review
- **Auto-decided, pending review:** Set `[tool.ruff] line-length = 120` in `pyproject.toml` so pre-existing `backend/tests/test_guard.py` assertions (up to 113 chars) pass `ruff check backend` cleanly without modifying the protected guard test suite.
- **Auto-decided, pending review:** Pinned `next` and `eslint-config-next` to `15.5.29` (with `outputFileTracingRoot` scoped to `frontend/`) and loaded `Noto_Sans_Sinhala`, `Noto_Sans_Tamil`, and `JetBrains_Mono` as variable Google Fonts to resolve a `next/font/google` build error encountered on `15.3.2`.

## Proposed Spec / FRD Changes
- None.

## Exact Next Step
- Start **Issue #2 (`feat/2-live-smoke-test`)**: implement `scripts/smoke_test.py` to verify live model IDs via `models.list()`, live GEE `JRC/GFC2020/V4` + 6-month cloud-masked Sentinel-2 composite, live Cloud Firestore read/write, and `< 5 ms` local HDX ADM4 + WDPA `shapely.STRtree` lookups from `backend/data/`.
