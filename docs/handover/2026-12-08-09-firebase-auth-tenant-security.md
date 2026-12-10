# Handover: 2026-12-08 - Issue #9 (`feat/9-firebase-auth-tenant-security`)

## Done
- **Firebase Auth Gate on `/watch` (`frontend/src/lib/firebaseAuth.ts`, `frontend/src/components/watch/WatchAuthGate.tsx`, `frontend/src/components/watch/SupplyWatchClient.tsx`, `frontend/src/lib/api.ts`):**
  - Added pinned `firebase@13.4.0` client SDK (with `allowBuilds` for `@firebase/util` and `protobufjs` in `frontend/pnpm-workspace.yaml`).
  - Built `WatchAuthGate` with Email/Password Sign In, Create Account (including organization name & role), and Google Sign-In with zero demo-bypass buttons.
  - Enforced auth gate before rendering the Supply & Forest Watch workspace, wired `bootstrapWorkspace` on first sign-in to initialize isolated `/workspaces/{tenant_uid}` in Firestore, added `Sign out` header action, and connected `Clear draft & demo records` to `POST /api/v1/workspace/reset`.
- **Tenant-Isolated Workspace Endpoints & Auth Hardening (`backend/app/core/auth.py`, `backend/app/db/firestore_repo.py`, `backend/app/api/v1/workspace.py`, `firebase.json`):**
  - Hardened `_validate_uid` against path traversal and malformed UIDs across Firebase JWT and test tokens.
  - Added `get_workspace`, atomic transactional `decrement_rate_limit`, and PII-sanitized `ensure_workspace` locking `role="member"` and Phase 1 rule packs/modules.
  - Implemented tenant-scoped `/api/v1/workspace/me`, `/bootstrap` (`extra="forbid"`), `/batches`, `/batches/{batch_id}`, `/batch/{batch_id}/status`, `/batch/{batch_id}/sign-off` (human attestations, RED override block, mandatory `NAR` check for HS `4011`/`4013`, SHA-256 dossier digest, atomic annual ledger accumulation), `/batch/{batch_id}/export/traces`, `/batch/{batch_id}/export/dossier`, `/ledger`, and `/reset`.
  - Added root `firebase.json` pointing to `firestore.rules`.
- **Distributed Firestore Rate Limits & `DAILY_GEMINI_CAP` (`backend/app/core/rate_limit.py`, `backend/app/core/config.py`, `backend/app/main.py`, `backend/app/api/v1/plot.py`, `backend/app/api/v1/kb.py`, `backend/app/services/ai_gateway.py`, `backend/app/services/adk_pipeline.py`):**
  - Implemented `DistributedRateLimiter` backed by Firestore atomic counters (`10/hr` Vision, `20/hr` Audit, `15/hr` Atlas Q&A, `120/hr` public read) with SHA-256 IP bucket hashing, rightmost-hop `X-Forwarded-For` extraction, `Retry-After` `429` responses, and `refund_hourly_quota` when upstream AI or satellite calls fail or time out.
  - Enforced `DAILY_GEMINI_CAP` on AI intake while keeping deterministic plot audit, HDX GN search, WDPA nearby reserves, and SQLite FTS5 KB search 100% functional.
- **Security, Firestore Rules & Rate-Limit Tests (`backend/tests/test_security_and_rate_limits.py`):**
  - Added end-to-end tests covering cross-tenant isolation (`401`/`404` across all workspace routes), privilege-escalation rejection (`422`), `RED` override blocks, `NAR` sign-off enforcement, `APPROVED` immutability, `firestore.rules` parser & evaluator verification (cross-tenant deny + direct client write deny), hourly rate limits + failed upstream refunds, multi-instance counter sharing, `DAILY_GEMINI_CAP` exhaustion, and `X-Forwarded-For` anti-spoofing.

## Checks Run
- `.\.venv\Scripts\ruff.exe check backend scripts`: passed (`All checks passed!`, exit 0).
- `$env:AUTH_MODE='test'; .\.venv\Scripts\pytest.exe backend/tests -q`: **86/86 passed** in 46.96s (exit 0).
- `pnpm --dir frontend lint`, `pnpm --dir frontend typecheck`, `pnpm --dir frontend build`: all passed (`No ESLint warnings or errors`, `tsc --noEmit` exit 0, `7/7` static pages built).
- Hygiene: `git ls-files backend/data` returned only `backend/data/README.md`; frontend copy hygiene passed (`HYGIENE_OK`: zero long dashes, zero emoji, zero hardcoded brand/assistant names outside `brand.ts`).
- Browser QA (`http://localhost:3004` at `1440x900` and `390x844`, production server stopped after verification):
  - `/watch` (`1440x900` & `390x844`): Auth Gate rendered (`Sign in` / `Create account` tabs, `Work email`, `Password`, `Continue with Google`, `Open Forest-Safe Plot Check`), zero demo-bypass buttons, workspace hidden while signed out, 0 console errors, 0 horizontal overflow (`1440px <= 1440px`, `375.2px <= 390px`), `48px` primary tap targets.
  - `/check` (`390x844`): opens directly with zero login, 0 console errors, 0 horizontal overflow (`375.2px <= 390px`), `/manifest.webmanifest` HTTP 200.
  - `/` (`1440x900`): HTTP 200, 0 console errors, 0 horizontal overflow.

## Review Outcome
- Parallel blind review (`review_gate.py`, Round 1): **PASS** (`0 must_fix` across Code & FRD and Security & Privacy reviewers).
- Non-blocking `should_fix` notes queued for Issue #10 (`feat/10-tab2-forest-watch-export`):
  - Pass registration `org_name`/`org_type` before `createAccountWithEmail` (or invoke `bootstrapWorkspace` directly after signup) in `WatchAuthGate.tsx` / `SupplyWatchClient.tsx` so `onAuthStateChanged` cannot race ahead of `pendingBootstrapRef.current`.
  - Wrap `CloudFirestoreRepository.approve_batch` in `@gcf.transactional` in `firestore_repo.py` to prevent concurrent sign-off races.
  - Require explicit `True` on all three attestations in `BatchSignOffRequest` (remove `True` defaults on `attest_original_permit` and `attest_eudr_compliance`) and validate `batch_id` path parameters in `workspace.py`.

## Auto-Decided, Pending Review
- **Approved (1A - Issue #9):** Kept `validate_runtime_security` blocking `ENVIRONMENT=production` with `AUTH_MODE=test` while allowing `ENVIRONMENT=staging` in unit tests so existing `test_gis_bootstrap.py` GCS-loader coverage stays green (`staging` Cloud Run deployments enforce `AUTH_MODE=firebase` via service env).
- **Approved (2A - Issue #9):** Added a `public_read` distributed hourly rate limit (`120 req/hr per IP`, configurable via `RATE_LIMIT_PUBLIC_READ_PER_HOUR`) on `GET /api/v1/plot/gn-search`, `GET /api/v1/plot/nearby-reserves`, and `GET /api/v1/kb/search` (per Issue #8 handover 1A).
- **Approved (3A - Issue #9):** Resolved client IPs from the rightmost trusted `X-Forwarded-For` hop (`TRUSTED_PROXY_HOPS=1`) and stored only 16-char SHA-256 IP hashes in Firestore rate-limit bucket IDs so raw IPs are never persisted.

## Proposed Spec / FRD Changes
- None.

## Exact Next Step
- Start **Issue #10 (`feat/10-tab2-forest-watch-export`)**: Wire live multi-plot async batch audit (`POST /api/v1/workspace/batch/audit` + progressive `GET /status` + `idempotency_key`), Rainforest Watchdog Sweep (`POST /api/v1/workspace/watchdog/sweep`), RAM-only field/drone photo inspection (`POST /api/v1/workspace/plot/{id}/inspect-photo`), RRISL volume & cumulative annual ledger checks, and live human sign-off + TRACES GeoJSON / SHA-256 dossier exports in `/watch` per `docs/MILESTONES.md` (Day 3, Wed 9 Dec).
