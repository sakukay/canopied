# Confirmed Product Decisions Log

**Precedence:** `AGENTS.md hard rules > docs/product-decisions.md > docs/FRD.md > .agents/skills/ui-standards/SKILL.md`

Confirmed runtime product decisions are appended here by the Planner/Lead only. Any entry added here overrides `docs/FRD.md` until synced.

| ID | Date | Decision | Rationale |
|---|---|---|---|
| **D-01** | 2026-12-07 | Forest-First hierarchy (`Forest map` default Tab 2 hero; `Export for EU (TRACES)` automatic final receipt) | Aligns center of gravity with Sustainability impact while mirroring leading B2B platforms. |
| **D-02** | 2026-12-07 | Lead with 3 directly measured metrics (no fuzzy `tCO2e` headline) | Eliminates rough-multiplier criticism while showcasing exact GEE/WDPA/deterministic outputs. |
| **D-03** | 2026-12-07 | Configurable `Canopied` & `Atlas` branding via env/config (`brand.ts` / `config.py`) | Allows instant rebranding with zero hardcoded strings. |
| **D-04** | 2026-12-07 | Embedded Action Agent `Atlas` (8 allowed tools, 3 hard-blocked safety boundaries, zero floating chatbot) | Unmistakable agentic UX with zero compliance risk. |
| **D-05** | 2026-12-07 | Firebase Auth on `/watch` + zero login on `/check`; Cloud Firestore for persistent tenant state + read-only SQLite FTS5 for KB | Eliminates Cloud Run ephemeral disk & multi-instance split-brain; enforces Firestore Security Rules isolation. |
| **D-06** | 2026-12-07 | 100% Deterministic 8-Case Verdict Table in Rule-Pack (Python decides; LLM only explains & adds photo notes, never softens) | Guarantees 100% reproducible triage accuracy and Responsible AI compliance. |
| **D-07** | 2026-12-07 | Billed GCP project for AI API + Sri Lanka PDPA (2022) Privacy Notice + git-ignored `backend/data/` (WDPA licence safety) | Ensures zero-training privacy guarantee and prevents WDPA redistribution in public repo. |
| **D-08** | 2026-12-07 | Installable Mobile PWA (`manifest.ts`, standalone display, Service Worker) + `IndexedDB` `<canvas>` queue + 24-hr TTL + 1-tap delete | Native mobile-app ergonomics for rural phones without app-store friction or shared-phone privacy leaks. |
| **D-09** | 2026-12-07 | Single `GEESatelliteProvider` (6-month cloud-masked Sentinel-2 composites) + Firestore cache behind pluggable `SatelliteProvider` adapter | Keeps Phase 1 scope lean, avoids monsoon cloud blanks, and enables clean commercial provider swap in Phase 2. |
| **D-10** | 2026-12-07 | Hosting locked to Firebase App Hosting + Google Cloud Run (`asia-south1`); Autonomous Night-Shift merges green reviewed `feat/*` PRs into `develop` (`main` human-only) | Unified Google Cloud stack with Billing Budget Alerts and fast relay velocity. |
| **D-11** | 2026-12-07 | Keep merged `feat/*` and `fix/*` branches on GitHub (use `gh pr merge --squash` without `--delete-branch`) | Preserves visible per-slice branch history on GitHub. |
