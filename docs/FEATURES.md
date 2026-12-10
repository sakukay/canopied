# Canopied — Complete Feature & Safety Guide

Canopied is a rainforest-first geospatial verification and EU Deforestation Regulation (EUDR) due-diligence platform built for Sri Lanka's natural rubber supply chain. Every compliance calculation and verdict is executed by **100% deterministic Python, GIS, and satellite logic**, while **Atlas** (a Google ADK `LlmAgent` with 42 request-bound tools) makes the workflow accessible by voice, photo, or chat in English, Sinhala, and Tamil.

## Contents
1. [Tab 1: Forest-Safe Plot Check (`/check`)](#1-tab-1-forest-safe-plot-check-check)
2. [Tab 2: Supply & Forest Watch (`/watch`)](#2-tab-2-supply--forest-watch-watch)
3. [Embedded Action Assistant (`Atlas` — Google ADK `LlmAgent`)](#3-embedded-action-assistant-atlas--google-adk-llmagent)
4. [Deterministic Compliance, GIS & Satellite Engine](#4-deterministic-compliance-gis--satellite-engine)
5. [Printable Reports & Export Outputs](#5-printable-reports--export-outputs)
6. [Security, Privacy & Verification Proof](#6-security-privacy--verification-proof)

---

## 1. Tab 1: Forest-Safe Plot Check (`/check`)

Designed for smallholder rubber farmers, village collectors, and field officers on rural smartphones (**zero login required**):

- **Trilingual Native-Script Interface (`EN | සිංහල | தமிழ்`):** Full static dictionary parity across English, Sinhala, and Tamil with self-hosted Geist, Noto Sans Sinhala, and Noto Sans Tamil fonts.
- **Four Ways to Mark Land:**
  - **Use my location (Device GPS):** High-accuracy geolocation (`15 s` timeout, best of up to 3 readings, automatic standard-accuracy fallback on indoor devices, live accuracy circle, and mobile map-framing offset so the pin stays visible above the bottom sheet). Valid for plots `<= 4.00 ha`.
  - **Guided GPS Boundary Walk (`> 4.00 ha`):** Walk corner-to-corner using `"Add corner"` or spoken `"next"` (EN/SI/TA), with live corner count, undo, polygon closure, and deterministic Shapely/PyProj area validation (`POST /api/v1/plot/validate-geometry`).
  - **Draw on Satellite Map:** Tap corners directly on Esri satellite imagery with a toggleable **Protected forests** WDPA overlay layer.
  - **Upload a Map File:** Import `.geojson` or `.kml` boundaries with automatic `EPSG:4326` 6-decimal normalization and XXE protection.
- **3-Tier Land Legality Support (Inclusive of Deedless Smallholders):**
  - **Tier 1 (Deed + RDD Permit):** Cross-checks traditional Sri Lankan `A-R-P` (Acres-Roods-Perches) extent against mapped hectares and compares deed District/GN against GPS.
  - **Tier 2 (RDD Permit Only):** Decodes Sri Lanka's 7-part RDD planting/replanting permit format (`YYYY/cycle/NP|RP/range/S|E/DISTRICT/serial`).
  - **Tier 3 (Inherited / Family Land, No Deed):** Never punishes honest forest-free smallholders; generates a printable trilingual **Form RC123 + Grama Niladhari land confirmation checklist** so they can regularize papers and remain in EU supply chains.
- **RAM-Only Photo Intake:** Optional snap-to-fill for Sinhala, Tamil, English, or mixed deeds and permits (processed strictly in `io.BytesIO` RAM and discarded in `finally:`), highlighting low-confidence fields for human review and masking Sri Lankan NICs and phone numbers automatically.
- **Offline-First Mobile PWA:** Installable PWA (`manifest.webmanifest`, service worker) with `IndexedDB` draft queue, retry-safe sync when connectivity returns, 24-hour auto-expiry, and a 1-tap button to wipe drafts on shared rural phones.
- **Portable Farmer-to-Buyer Outputs:**
  - **Download Land Report (`.geojson`):** Machine-readable `EPSG:4326` 6-decimal land boundary + pre-check verdict, area, HDX location, permit, reserve distance, satellite baseline, and RRISL annual kg/yr capacity ready to upload straight into Forest Watch.
  - **Printable A4 Land Report PDF, Fix Card PDF, Form RC123 Checklist PDF** and **WhatsApp Share** summary.

---

## 2. Tab 2: Supply & Forest Watch (`/watch`)

Authenticated multi-tenant workspace for SME rubber exporters, factory compliance officers, auditors, forest watchdogs, and NGOs:

- **Forest Map (Default Hero):**
  - Full-width satellite canvas with auto-refreshing **WDPA protected-forest overlays**, a toggleable **Protected forests** layer pill, and zoom-decluttered reserve labels (`zoom >= 12`, max 5 non-overlapping viewport labels + sticky hover tooltips at all zoom levels).
  - Three directly measured headline KPIs: Forest-Free Verified (`%` / `ha`), Inside Protected Forest (`ha`), and Flagged Plots (`RED` / `AMBER`).
  - Interactive plot drawer with status filters (`All`, `Ready`, `Review`, `Not ready`, `3 km buffer`), inline 1-tap group rename, and multi-plot highlight bars.
- **Multi-Plot Batch Screening (`<= 50` plots per group):**
  - Upload `.csv`, `.geojson`, or `.kml` supplier files, add single plots manually or via GPS, or load realistic pre-seeded Sri Lankan sample scenarios (`Clean`, `Rainforest`, `Replanted`).
  - Async parallel compliance pipeline checking geometry, HDX ADM4, WDPA reserves, JRC 2020 baseline, Hansen/UMD + RADD post-2020 loss, and RRISL yield caps.
- **Visual 2020 vs. Today Evidence & Replanting Protection:**
  - Side-by-side cloud-masked 6-month **Sentinel-2 (`10m`)** median composites (`2020` baseline vs. latest 6 months) fetched in parallel with a wide `550 m` visual landscape crop and stored as non-expiring inline `data:image/jpeg;base64,...` thumbnails (with clean fallback if imagery is unavailable).
  - **Protects Legal 30-Year Rubber Replanting:** Plots with post-2020 clearing outside protected reserves that hold a valid RDD Replanting (`RP`) permit receive **`AMBER` (Needs Review)** instead of an unfair `RED` ban; officers can optionally inspect a RAM-only field/drone canopy photo and record a human replanting confirmation.
- **Live Rainforest Watchdog Sweep & Anonymised Authority Reports:**
  - Ranks encroachment and post-2020 clearing alerts while styling 3 km proximity notices on `GREEN` plots as calm informational monitoring notices.
  - Generates 1-click WhatsApp alerts and an **anonymised Forest Department & RDD Incident Summary** containing zero personal farmer PII.
- **Volume Checks & Cumulative Annual Ledger:**
  - RRISL 3-zone annualized yield screening (`<= 1,500` Normal / `1,500–2,500` Review / `> 2,500 kg/ha/yr` Flagged), adjusted for HS customs code (`4001`, `4011`, `4013`, `4015`), Natural Rubber Content (`BOM %`), and harvest window.
  - Firestore-backed **`2026 yearly record` cumulative ledger** across approved shipments (auto-refreshing immediately upon sign-off) to stop illegal rubber from being laundered under a legal smallholder's annual capacity.
- **Human Sign-Off, EU TRACES NT v3.0 Export & Audit Lock:**
  - Export stays locked until zero unresolved `RED` or `AMBER` flags remain and a human compliance officer completes three mandatory first-person attestations and types their full name.
  - Produces a validated **EU TRACES NT v3.0 `.geojson`** (`EPSG:4326`, 6 decimals, `<= 25 MB`, HS `4011`/`4013` `NAR` supplementary units), a **Tamper-proof verification seal (`SHA-256`)**, a downloadable JSON audit dossier, and a formatted **Signed Batch Compliance Audit Report PDF**.
  - Signed `APPROVED` groups are strictly **immutable** (per EU EUDR 5-year audit retention) and include a 1-click **Duplicate as new draft** shortcut to start a fresh editable shipment.
- **Profile & Organisation Settings (`/profile` & in-app Watch modal):** Live tenant-scoped organisation profile (`GET`/`PATCH /api/v1/workspace/profile`), workspace summary counts, password reset, and sign-out.

---

## 3. Embedded Action Assistant (`Atlas` — Google ADK `LlmAgent`)

Embedded on both `/check` and `/watch` behind `ATLAS_MODE=agent|legacy` (`backend/app/services/atlas_agent.py` & `backend/app/services/atlas_tools.py`):

- **Real Google ADK `LlmAgent` + `42` Request-Bound Tools:**
  - **`25` Forest Watch tools:** `get_group_overview`, `find_plots` (with fuzzy reserve matching, e.g. `"hurlu forest"` -> Hurulu), `get_plot`, `get_yield_headroom`, `search_eudr_rules`, `open_plot`, `filter_plots`, `switch_view`, `run_forest_sweep`, `prepare_volume_check`, `open_add_plot`, `open_upload`, `draft_forest_summary`, `switch_group`, `load_sample`, `print_audit_report`, `create_group`, `rename_group`, `add_plot`, `remove_plot`, `delete_group`, `reset_workspace`, `import_plots_from_files`, `read_attachments`, `draft_plots_from_list`.
  - **`19` Plot Check tools:** `get_form_state`, `lookup_village`, `center_map_on_village`, `fill_plot_form`, `go_to_step`, `use_device_location`, `start_boundary_walk`, `read_attachments`, `run_plot_audit`, `show_fix_card`, `save_for_later`, `open_saved_drafts`, `sync_drafts`, `clear_drafts`, `load_draft`, `clear_map`, `reset_papers`, `check_another_plot`, `search_eudr_rules` (`2` tools shared across tabs -> **`42` distinct tools**).
  - Bounded at max **5 tool calls per turn** via ADK `before_tool_callback`, with a compact server-built group snapshot injected every turn and `max_output_tokens=4096` for clean Sinhala and Tamil responses.
- **Live SSE Streaming, Proactive Opener & Plot Focus:**
  - `POST /api/v1/atlas/assist/stream` streams real-time tool step chips (`Reading your plots`, `Measuring distance to reserves`, `Opening KL-DOD-101`), early `event: transcript` updates (~1-2 s after voice upload), incremental PII-filtered text deltas, clickable follow-up suggestion chips, and an automatic `"Add deed or permit details"` chip after location-only checks.
  - `GET /api/v1/atlas/opener` delivers a deterministic `<50 ms` proactive status summary + chips when opening Atlas on a Forest Watch group (zero extra LLM cost).
  - `"Ask about this plot"` binds `selected_plot_id` into Atlas so short follow-ups like `"Why?"` resolve immediately against that plot.
- **Client Action Executor & Voice Control:**
  - Browser action executor (`frontend/src/lib/atlasActionExecutor.ts`, max `6` round-trips) reuses live UI handlers (`CAPTURE_GPS`, `START_GPS_WALK`, `CENTER_MAP`, `FILL_FORM`, `GO_TO_STEP`, `OPEN_PLOT`, `FILTER_VIEW`, `SWITCH_VIEW`, etc.) and returns `action_results` automatically using HMAC-SHA256 signed single-use continuation tokens.
  - Multilingual voice recording (`MediaRecorder` -> RAM-only Gemini transcription across EN/SI/TA/Singlish/Tanglish) with a live Web Audio `AnalyserNode` mic-volume meter below `.orb`, optional `SpeechSynthesis` voice readout toggle, and automatic conversation-language continuity across empty-message turns.
- **Agentic Messy Multimodal Intake (Up to 6 Attachments, RAM-Only):**
  - Accepts up to 6 photos, PDFs, audio notes, or `.csv`/`.geojson`/`.kml` files in one turn.
  - Reconciles multi-page deeds + permits, infers legality tier, extracts real photo EXIF GPS via a zero-dependency pure-Python RAM parser (`backend/app/domain/exif_gps.py`) proposing pins strictly labelled `"From your photo, please confirm"`, parses handwritten supplier lists into a human review modal (`draft_plots_from_list`), and runs deterministic CSV/GeoJSON/KML chat imports behind a preview card + Yes/No confirmation card.
- **Inline Yes/No Confirmation Cards & Absolute AI Safety Wall:**
  - Every data-changing draft action (`create_group`, `rename_group`, `add_plot`, `remove_plot`, `delete_group`, `reset_workspace`, `import_plots_from_files`) requires an explicit human Yes/No confirmation card (and is strictly refused on signed `APPROVED` groups).
  - **Zero tools exist** to sign off batches, export EU TRACES files, soften/override `RED` or `AMBER` verdicts, confirm replanting, mutate `APPROVED` batches, or invent GPS/plot boundaries — enforced both by tool absence and server-side hard-block pre-checks (`backend/app/domain/atlas_policy.py`).

---

## 4. Deterministic Compliance, GIS & Satellite Engine

- **Geometry & Area (`backend/app/domain/geometry.py`, `arp.py`):** `Shapely` + `PyProj` (`WGS84`), `EPSG:4326` 6-decimal rounding, `>= 0.1 ha` minimum area, `> 4.00 ha` mandatory closed-polygon rule, blank-point 4 ha trap, and Sri Lankan `A-R-P` -> hectare conversion.
- **Sub-5 ms Local Spatial Indexes (`backend/app/domain/gis_index.py`):** Startup-indexed `STRtree` over Sri Lanka HDX ADM4 (Province / District / DS / GN) and Protected Planet WDPA reserves (loaded at runtime from private GCS or local git-ignored `backend/data/`, honoring WDPA non-redistribution terms).
- **Pluggable 8-Case Verdict Decision Table (`backend/rule_packs/EUDR_SL_RUBBER_2026.json`, `verdict.py`):** Deterministic `GREEN` / `AMBER` / `RED` rulings separating protected-forest encroachment and unpermitted post-2020 deforestation from pre-cutoff rubber and legal 30-year replanting.
- **Google Earth Engine (`backend/app/services/satellite_gateway.py`):** Evaluates `JRC/GFC2020/V4`, Hansen/UMD Global Forest Change, and Wageningen RADD alerts, then downloads 2020 and current Sentinel-2 (`10m`) thumbnails concurrently in a separate best-effort `8 s` budget (never aborting verified forest stats) with a 6-hour Firestore cache.
- **Cited Legal Knowledge Base (`backend/app/data/kb_fts.db`):** Read-only SQLite FTS5 index of the EU EUDR User Guide v3.0 queried on demand via `search_eudr_rules`.

---

## 5. Printable Reports & Export Outputs

Canopied includes 6 formatted, print-ready A4 templates (`frontend/src/lib/landReport.ts`) plus machine-readable geospatial exports:
1. **Portable Pre-Check Land Report (`.geojson`)** — exact `EPSG:4326` 6-decimal boundary + compliance metadata for buyers.
2. **Printable Land Report Summary (A4 PDF)** — verdict, mapped area, HDX location, reserve distance, satellite baseline, RRISL capacity, and fix steps.
3. **Printable Fix Card (A4 PDF)** — plain-language remediation steps for `AMBER` or `RED` plots.
4. **Printable Form RC123 & Grama Niladhari Checklist (A4 PDF)** — pre-filled trilingual checklist for deedless/inherited family land smallholders.
5. **Anonymised Forest Department & RDD Incident Summary (A4 PDF / Copy)** — zero-PII watchdog summary for environmental authorities.
6. **Signed Batch Compliance Audit Report (A4 PDF) + EU TRACES NT v3.0 `.geojson` + SHA-256 Audit Dossier JSON** — complete exporter compliance package with tamper-proof verification seal and 5-year EUDR retention attestations.

---

## 6. Security, Privacy & Verification Proof

- **Zero Raw Media Persistence:** All deed photos, permits, voice notes, and field canopy photos remain strictly in `io.BytesIO` RAM and are truncated/closed inside `finally:` blocks.
- **Sri Lanka PDPA (2022) PII Masking:** 9-digit/12-digit NICs and Sri Lankan phone numbers are masked across API payloads, SSE delta streams (with chunk-boundary holdback), trace steps, and server logs.
- **Multi-Tenant Firestore Isolation:** Server-verified Firebase JWTs and `firestore.rules` enforce cross-tenant deny (`404`/`403`) across `workspaces`, `batches`, `plots`, and `annual_ledger`.
- **Automated Verification (`192` Tests + `50`-Plot Benchmark):**
  - `132` backend pytest tests (`AUTH_MODE=test pytest backend/tests`), including the runnable 50-plot Sri Lankan benchmark (`backend/tests/test_benchmark_50_plots.py` & `scripts/run_benchmark.py`), all 25+ Atlas ADK `LlmAgent` acceptance cases, SSE streaming, HMAC continuation tokens, PII redaction, and cross-tenant isolation.
  - `60` frontend automated tests (`pnpm --dir frontend test`) covering website routes, Plot Check, Forest Watch, Atlas streaming/executor, GPS fallback, and EN/SI/TA i18n parity.
