# Phase 1 Milestones, Slice Plan & Cut Line

**Delivery Deadline:** Thu 10 Dec 2026, 23:59  
**Feature Freeze:** Thu 10 Dec 2026, 12:00 PM (zero new features after noon; bug fixes, polish, and pre-public audit only)  
**Branch Convention:** `feat/<issue>-<slug>` off `develop` -> PR with `Closes #<issue>` -> squash-merge to `develop` when CI + blind review are green.

## Vertical-Slice Build Order (12 GitHub Issues)

| Issue | Branch Slug | Features | Target Window & Merge-By | Done When (Summary — Full Criteria in `docs/FRD.md` §4.4) |
|---|---|---|---|---|
| **#1** | `feat/1-foundation-scaffold` | Repo scaffold, FastAPI + Next.js skeletons, `brand.ts`/`config.py`, Firestore repo + `firestore.rules`, CI green | **Day 1 (Mon 7 Dec)** | Backend & frontend skeletons boot, `/api/v1/health` passes, `test_guard.py` + `ruff` + `pnpm lint/typecheck/build` green in CI. |
| **#2** | `feat/2-live-smoke-test` | Hour-0 live dependency smoke test (AI models, GEE, Firestore, HDX+WDPA `STRtree`) | **Day 1 (Mon 7 Dec)** | `scripts/smoke_test.py` proves live model IDs, live GEE `JRC/GFC2020/V4` + Sentinel-2 composite, Firestore read/write, and `<5 ms` local `STRtree` lookup. |
| **#3** | `feat/3-deterministic-engine` | `F-04`, `F-05`, `F-07`, `F-08`, `F-09`, `F-11`, `F-14`, `F-17` (math, GIS, 8-case verdict, RRISL, NIC redactor) | **Day 1 (Mon 7 Dec)** | 100% unit tests pass: A-R-P math (6 dec), TRACES geometry + blank-point 4 ha trap, HDX ocean catch, WDPA Sinharaja RED, all 8 verdict cases, RRISL 3-zone + NAR, 9/12-digit NIC masking. |
| **#4** | `feat/4-gee-satellite-provider` | `F-10` (`SatelliteProvider` + `GEESatelliteProvider` + 6-mo cloud-masked S2 composites + Firestore cache) | **Day 1 (Mon 7 Dec)** | Live GEE returns JRC 2020 + post-2020 loss + cloud-masked 2020/2026 URLs; cached repeat `<50 ms`; simulated 15s timeout & >80% cloud fallback pass cleanly. |
| **#5** | `feat/5-adk-pipeline-kb` | `F-03`, `F-06`, `F-15`, `F-18` (3-level ADK pipeline, RAM-only Vision, Tier 3 RC123, read-only SQLite FTS5 KB) | **Day 2 (Tue 8 Dec)** | RAM-only Vision extracts fields w/ confidence + zero disk persistence; Tier 3 generates trilingual `RC123`; `search_eudr_knowledge_base` returns verbatim EU Manual v3.0 page citations; trace streams cleanly. |
| **#6** | `feat/6-vertical-slice-check` | **First-3-Hours Proof-of-Life:** End-to-end `/check` loop (Map + Deed Vision + GEE + 8-case verdict) | **Day 1 (Mon 7 Dec, 23:00)** | Live browser verifies all 3 plots on `/check`: (a) Kalutara clean -> Green, (b) Sinharaja overlap -> Red, (c) Post-2020 loss outside reserve w/ `RP` -> Amber. |
| **#7** | `feat/7-route-b-design-pwa-i18n` | `F-01`, `F-02`, `F-18` (Route B shells for `/`, `/check`, `/watch`, `tokens.css`, PWA manifest/SW, `EN/SI/TA`) | **Day 2 (Tue 8 Dec)** | Passes 14-point design QA gate at `390x844` & `1440x900`; zero long dashes/emoji/hardcoded brand names; valid `/manifest.webmanifest` + SW + iOS hint; human approves `docs/design-reference/` baselines. |
| **#8** | `feat/8-tab1-offline-fix-cards` | `F-01`, `F-02`, `F-06`, `F-18` (`IndexedDB` offline queue, `<canvas>` compression, retry-safe sync, Fix Cards, Land Report) | **Day 2 (Tue 8 Dec, 23:00)** | Offline 2-draft save -> failed sync -> retry succeeds w/ zero duplicates & auto-purges Blobs; 1-tap phone wipe empties IndexedDB; GPS-denied fallback works; trilingual WhatsApp/printable Fix Cards work. |
| **#9** | `feat/9-firebase-auth-tenant-security` | `F-17`, `F-21` (Firebase Auth `/watch` login/register, Firestore Security Rules, distributed rate limits & cap) | **Day 3 (Wed 9 Dec)** | Cross-tenant isolation tests prove Tenant B blocked (`403`/`404`) from Tenant A; Firestore rules deny client writes; `DAILY_GEMINI_CAP` triggers calm `429` while deterministic checks keep working. |
| **#10** | `feat/10-tab2-forest-watch-export` | `F-12`, `F-13`, `F-14`, `F-16`, `F-19`, `F-23` (Forest Map hero, async batch audit, Watchdog Sweep, Volume Ledger, Sign-Off & TRACES Export) | **Day 3 (Wed 9 Dec)** | New-user empty state + `Try a sample`; 20-plot async batch + `idempotency_key`; Watchdog `wa.me` + anonymized JSON; cumulative ledger blocks 2nd-shipment abuse; sign-off locks immutable `APPROVED` batch + TRACES `.geojson` + SHA-256 dossier. |
| **#11** | `feat/11-embedded-atlas-tools` | `F-22` (Tab 1 Speak/Snap bar, Tab 2 Map Command Bar + Docked Rail, 8 allowed ADK tools, 3 hard blocks, Singlish/Tanglish) | **Day 3 (Wed 9 Dec)** | All 8 tools work; server tests confirm hard-block on GPS invention, verdict softening & sign-off/export; Singlish/Tanglish input replies accurately in chosen UI language. |
| **#12** | `feat/12-benchmark-and-info-modal` | `F-20` (Automated 50-plot benchmark suite, `GET /system/benchmark`, `How it works & accuracy` modal + PDPA notice) | **Day 3 (Wed 9 Dec, 23:00)** | 50-plot benchmark passes with published Precision, Recall, 0% Math Errors, 0% PII Leakage, 100% Cross-Tenant Isolation; modal renders live metrics & PDPA 2022 notice. |

## Strict Cut Line (Trigger Only If Behind Schedule)
- **Day 1 (18:00):** If GEE live thumbnails stall, ship JRC 2020 + Hansen stats with cached composite URLs to pass #6, then restore live composites Day 2 morning.
- **Day 2 (21:00):** If Tap-to-Speak audio mic in `Atlas` is not merged, **cut audio mic** and ship typed `Atlas` + Snap Deed + Singlish/Tanglish text cleanly.
- **Day 3 (15:00):** If Walk-Boundary live GPS polyline tracking or binary PDF Dossier is not merged, **drop both** (keep 1-tap GPS + draw + KML/GeoJSON, and printable HTML + JSON Dossier).
- **Day 3 (20:00):** If Tab 2 `Atlas` Map Command Bar slips, keep Tab 1 intake + Tab 2 Cited Q&A Inspector Rail.
- **Day 4 (12:00 PM):** **HARD FEATURE FREEZE.** Bug fixes, copy polish, and `.agents/skills/pre-public-audit/SKILL.md` only.
