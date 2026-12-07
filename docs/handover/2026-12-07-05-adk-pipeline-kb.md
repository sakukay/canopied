# Handover: 2026-12-07 — Issue #5 (`feat/5-adk-pipeline-kb`)

## Done
- Pinned `fastapi==0.165.2`, `google-adk==2.16.0`, and `python-multipart==0.0.34` in `backend/requirements.txt` and added runtime settings (`gemini_timeout_seconds=20.0`, `max_upload_bytes=5MB`, `kb_fts_db_path`, `resolved_kb_fts_db_path`) in `backend/app/core/config.py`.
- Built the read-only SQLite FTS5 EUDR knowledge base (`backend/app/db/kb_corpus.py`, `scripts/build_kb_fts.py`, `backend/app/data/kb_fts.db` with 15 regulatory and agronomic entries) and `KnowledgeBaseStore` / `search_eudr_knowledge_base` (`backend/app/db/kb_fts.py`) opening strictly in `?mode=ro` URI + `PRAGMA query_only = ON` with sanitized FTS5 queries and `GET /api/v1/kb/search` (`backend/app/api/v1/kb.py`).
- Implemented deterministic trilingual (`en`, `si`, `ta`) Form `RC123` + Grama Niladhari Land Confirmation Checklists and Fix Cards in `backend/app/domain/remediation.py` with PII redaction, zero long dashes, zero emoji, configurable app naming, and exact FRD watermark copy.
- Implemented the single centralized AI gateway (`backend/app/services/ai_gateway.py`) handling RAM-only `io.BytesIO` vision/document/photo processing discarded in `finally:`, `<0.80` low-confidence field flagging, 9/12-digit NIC and phone masking, prompt-injection delimiting, 5 MB and strict MIME validation, 20 s timeout protection, and fair `DAILY_GEMINI_CAP` accounting via `get_rate_limit_count` (`backend/app/db/firestore_repo.py`) so failed upstream calls do not burn quota.
- Built the 3-level Google ADK `Workflow` + `Runner` orchestration pipeline (`backend/app/services/adk_pipeline.py`) linking `_PerceptionIntakeAgent` (Level 1), `_DeterministicVerificationAgent` (Level 2: TRACES geometry, A-R-P math, RDD permit + 4-way consistency, HDX/WDPA STRtree, GEE satellite check, RRISL capacity, locked 8-case Verdict Table with fail-closed `SATELLITE_UNVERIFIED_REVIEW` guard), and `_ExplanationRemediationAgent` (Level 3: FTS5 citations, trilingual Fix Card / Form `RC123`, `attach_explanation` verdict lock), plus live `TraceStep` streaming via `POST /api/v1/plot/audit`, `POST /api/v1/plot/audit/stream` (SSE), and RAM-only `_RamOnlyMultiPartParser` `POST /api/v1/plot/intake-document` (`backend/app/api/v1/plot.py`, wired in `backend/app/main.py`).
- Added 13 new tests across `backend/tests/test_kb_fts.py`, `backend/tests/test_remediation.py`, and `backend/tests/test_ai_gateway_and_adk_pipeline.py` (including 1.5 MB RAM-only upload verification ensuring `SpooledTemporaryFile` is never invoked, `NaN`/`Infinity` coercion guards, PII masking, SSE streaming, and verdict lock tests).

## Checks Run
- `.\.venv\Scripts\ruff.exe check backend scripts`: passed (`All checks passed!`, exit 0).
- `AUTH_MODE=test .\.venv\Scripts\pytest.exe backend/tests -v`: **71/71 passed** (exit 0, 0 warnings).
- `pnpm --dir frontend lint`, `pnpm --dir frontend typecheck`, `pnpm --dir frontend build`: all passed (exit 0, 6/6 static pages generated).
- Hygiene: `git ls-files backend/data` returned only `backend/data/README.md`.
- `.\.venv\Scripts\python.exe scripts/smoke_test.py --only ai`: `OVERALL: PASS` (`catalog=28`, configured models verified).
- Live AI smoke check: `search_eudr_knowledge_base("blank point 4 ha TRACES")` returned `EUDR User Guide v3.0, p. 30`; live `AIGateway.explain_verdict` succeeded (`fallback: False`) on available catalog model while transient upstream `503 UNAVAILABLE` responses degraded calmly with deterministic trilingual fallback and zero disk writes or PII leakage.

## Review Outcome
- Parallel blind review (`review_gate.py`):
  - Round 1: `FAIL` (`1 must_fix` on Starlette's 1 MB `SpooledTemporaryFile` default in `/plot/intake-document`, plus `4 should_fix` items).
  - Round 2 (after replacing default `UploadFile` spooler with `_RamOnlyMultiPartParser` + `_RamBytesIO` and fixing all 4 `should_fix` items): **PASS** (`0 must_fix` across both reviewers; final `should_fix` polish items for `math.isfinite` confidence clamping and `deed_arp` / `rdd_reference_id` PII masking also applied and re-verified).

## Auto-Decided, Pending Review
- **Approved (1A — Issue #5):** Used Google ADK 2.16.0 graph `Workflow(edges=[(START, level1), (level1, level2), (level2, level3)])` + `Runner` instead of `SequentialAgent` because ADK 2.16.0 deprecates `SequentialAgent` in favor of `Workflow`.
- **Approved (2A — Issue #5):** Added a fail-closed guard (`SATELLITE_UNVERIFIED_REVIEW`, `AMBER`) in `PlotAuditPipeline` whenever satellite or local GIS verification degrades and the deterministic verdict would otherwise be `GREEN`, while preserving `RED` verdicts (such as WDPA overlap).
- **Approved (3A — Issue #5):** Implemented `_RamOnlyMultiPartParser` with `_RamBytesIO` (`_rolled = False`) on `POST /api/v1/plot/intake-document` instead of Starlette's default 1 MB `SpooledTemporaryFile` so 1 MB to 5 MB deed/permit uploads remain strictly in RAM. Reuse this parser on Issue `#10`'s `/workspace/plot/{id}/inspect-photo` endpoint.

## Proposed Spec / FRD Changes
- None.

## Exact Next Step
- Start **Issue #6 (`feat/6-vertical-slice-check`)** — Day 1 `/check` end-to-end proof-of-life (Map + Deed Vision + GEE + 8-case verdict), merge-by Mon 7 Dec 23:00 per `docs/MILESTONES.md`.
