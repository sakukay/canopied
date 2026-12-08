# Handover: 2026-12-08 - Issue #12 (`feat/12-benchmark-and-info-modal`)

## Done
- **50-Plot Sri Lankan Ground-Truth Evaluation Benchmark (`backend/app/domain/benchmark_suite.py`, `scripts/run_benchmark.py`, `backend/app/data/benchmark_scorecard.json`):**
  - Built deterministic 50-case evaluation suite matching FRD §9:
    - `20` Clean Rubber Plots across Kalutara, Kegalle, Ratnapura, and Monaragala (points `<=4 ha` with 6-decimal `A-R-P` deed math, `>4 ha` polygons, pre-cutoff `CASE_7_PRE_CUTOFF_CLEAN`, and post-2020 `NP` non-forest `CASE_6_POST_2020_NP_NON_FOREST`).
    - `8` Protected-Forest Encroachments inside Sinharaja, Peak Wilderness, and Kanneliya WDPA reserves (`CASE_1_WDPA_OVERLAP` -> `RED`).
    - `6` Legitimate `RP` Replanting Plots outside WDPA with non-forest 2020 baseline and matching `RP` permits (`CASE_4_RP_REPLANTING_REVIEW` -> `AMBER`).
    - `4` Unverified Post-2020 Clearing / Forest-Conversion Cases (`CASE_3_UNVERIFIED_POST_2020_LOSS`, `CASE_2_2020_FOREST_CLEARED`, `CASE_5_POST_2020_NP_ON_FOREST` -> `RED`).
    - `6` Anti-Laundering & Ledger Traps (3x excess dry mass, cumulative multi-shipment plot reuse via Firestore ledger, `HS 4011`/`4013` missing `NAR`, `HS 4001` 60% latex DRC, `HS 4011` 20% BOM + `NAR` RRISL buffer review).
    - `6` Geometry, Coordinate & Privacy Traps (`>4 ha` point, blank-point `4 ha` trap, swapped lat/lon ocean coords, `<0.1 ha` plot, 9/12-digit NIC + phone masking + 6-decimal `A-R-P`, and cross-tenant workspace/ledger isolation).
  - Provided `build_benchmark_gis_fallback()` for CI environments without git-ignored `backend/data/`, and ran `scripts/run_benchmark.py` against real local HDX (`14,043` polygons) and WDPA (`679` reserves) to publish PII-free summary `backend/app/data/benchmark_scorecard.json`.
- **System Benchmark Endpoint (`backend/app/api/v1/system.py`, `backend/app/main.py`):**
  - Added open read-only `GET /api/v1/system/benchmark` returning `scorecard`, active `rule_pack` summary (`EUDR_SL_RUBBER_2026`), Sri Lanka PDPA (Act No. 9 of 2022) `privacy_notice` (including external processors and billed-API status), and clearly labeled Phase 1 Active / Phase 2 & Phase 3 Planned `roadmap`.
- **Live Unified `How it works & accuracy` Modal (`frontend/src/lib/api.ts`, `frontend/src/components/ui/HowItWorksModal.tsx`, `docs/design-deviations.md`):**
  - Added `fetchSystemBenchmark` client and wired live metrics (`50 / 50`, Precision, Recall, Deterministic Math Errors, NIC & Phone PII Leakage, Cross-Tenant Isolation, 6-category breakdown table, GIS index counts & latencies, Rule-Pack tags, PDPA 2022 processors, and Phase 1-3 roadmap) with loading skeleton, abort guard, and `48px` retry recovery.
- **Queued Issue #11 Cleanups & Regression Tests (`atlas_agent.py`, `atlas_policy.py`, `atlas.py`, `PlotCheckClient.tsx`, `SupplyWatchClient.tsx`, `AssistantInspectorRail.tsx`, `test_atlas_assistant.py`, `test_benchmark_50_plots.py`):**
  - Added `legality_tier` to `_summarize_plot_for_response`, wrapped `PlotPipelineRequest` in `try/except ValidationError`, expanded `_SIGNOFF_EXPORT_PATTERNS` for direct export imperatives and Singlish/Tanglish noun-before-verb phrasing, cleared `raw_bytes = None` in `atlas.py` `finally:`, preserved `FILL_FORM` `filledFields` alongside `response.intake` in `PlotCheckClient.tsx`, upgraded `/watch` Map Command Bar (`48px`) and quick-query chips (`44px`), and added full benchmark + synthetic deed RAM-only intake + Issue #11 regression tests.

## Checks Run
- `.\.venv\Scripts\python.exe scripts\run_benchmark.py`: `50/50 passed | GIS=real_hdx_wdpa_strtree (14043 HDX, 679 WDPA) | Precision=100.0% | Recall=100.0% | MathErr=0.0% | PIILeak=0.0% | TenantIso=100.0% | GISAvg=0.11ms | Total=13.19ms`.
- `.\.venv\Scripts\ruff.exe check backend scripts`: `All checks passed!` (exit 0).
- `$env:AUTH_MODE='test'; .\.venv\Scripts\pytest.exe backend/tests -q`: **101 passed in 32.79s** (exit 0).
- `pnpm --dir frontend lint`, `pnpm --dir frontend typecheck`, `pnpm --dir frontend build`: all passed (`No ESLint warnings or errors`, `tsc --noEmit` exit 0, `7/7` static pages built).
- Hygiene: `git ls-files backend/data` returned `backend/data/README.md` only; copy/brand/emoji/long-dash check passed (`HYGIENE_OK`).
- Browser QA (`http://localhost:3007` + `http://127.0.0.1:8000`, both stopped after QA):
  - Verified `/`, `/check`, and `/watch` at `1440x900` and `390x844`; `GET /api/v1/system/benchmark` returned HTTP `200`; modal rendered `50 / 50`, `100.0%` Precision, `100.0%` Recall, `0.0%` Math Errors, `0.0%` PII Leakage, `100.0%` Cross-Tenant Isolation, `14,043` HDX / `679` WDPA counts, all 6 categories, PDPA 2022 notice + 4 processors, and Phase 1-3 roadmap; `0` console errors; zero horizontal overflow; clean open/close.

## Review Outcome
- Parallel blind review (`review_gate.py`, Round 1): **PASS** (`0 must_fix` across Code & FRD and Security & Privacy reviewers).
- Non-blocking `should_fix` polish items resolved prior to commit: guarded `setLoading(false)` with `!signal?.aborted`, upgraded modal `Retry` button to `min-h-[48px]`, and added `legality_tier?: LegalityTier` to `AtlasMatchedPlotSummary` in `frontend/src/lib/api.ts`.

## Auto-Decided, Pending Review
- **1A (Issue #12):** Updated `docs/design-deviations.md` to clear the resolved `How it works & accuracy` placeholder Known Gap and record the live benchmark modal layout under `Pending Review` for human sign-off.
- **2A (Issue #12):** Committed aggregate PII-free `backend/app/data/benchmark_scorecard.json` (generated from local `14,043` HDX + `679` WDPA `STRtree`, zero WDPA geometries) as a read-only fallback for environments where `GISIndex` is not loaded at startup, while preferring live `run_50_plot_benchmark` whenever `GISIndex` is loaded.

## Proposed Spec / FRD Changes
- None.

## Exact Next Step
- All 12 Phase 1 feature slices are now merged to `develop` ahead of Day 3 (Wed 9 Dec, 23:00) and the Thu 10 Dec 12:00 PM Feature Freeze. Next: verify live Firebase App Hosting + Cloud Run staging deployment on phone & laptop, then run `.agents/skills/pre-public-audit/SKILL.md` on freeze day before flipping the repository public.
