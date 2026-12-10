# Canopied

**Keep Sri Lanka's rainforests standing, starting with forest-free rubber.**

Canopied is a rainforest-first geospatial verification and EU Deforestation Regulation (EUDR) due-diligence platform built for Sri Lanka's natural rubber supply chain. It helps rural smallholders, village collectors, SME exporters, third-party auditors, and forest watchdogs detect protected-forest encroachment and post-31 December 2020 deforestation *before* rubber is purchased — while protecting legitimate smallholders from false-positive bans during normal 30-year rubber replanting.

> **Full Feature & Safety Walkthrough:** See [docs/FEATURES.md](docs/FEATURES.md) for the complete breakdown of Plot Check, Forest Watch, Atlas (`42` ADK tools), deterministic EUDR rules, 6 printable A4 PDF reports, and privacy/security guardrails.

---

## Core Workflows

### 1. Forest-Safe Plot Check (`/check`) — Zero Login, Mobile PWA (`EN | සිංහල | தமிழ்`)
Built for smallholder rubber farmers, village collectors, and field officers on rural smartphones:
- **Location Capture:** 1-tap device GPS (`<= 4 ha`), guided GPS boundary walk (`> 4 ha`), interactive boundary drawing on Esri satellite imagery (`Leaflet`), or `.kml` / `.geojson` upload with deterministic geodesic area calculation (`A-R-P` and hectares) and a toggleable **Protected forests** WDPA map layer.
- **Zero-Retention Document Intake:** Reads Sinhala, Tamil, English, or mixed paper deeds and RDD planting permits in server RAM (`io.BytesIO`, up to 6 attachments per turn), masking Sri Lankan NICs and phone numbers automatically.
- **3-Tier Legality Support:** Supports full deed + permit (Tier 1), RDD permit only (Tier 2), and undivided/inherited family land (Tier 3, generating a printable trilingual Form `RC123` + Grama Niladhari land confirmation checklist).
- **Offline-First Field Queue:** Installable mobile PWA with `IndexedDB` compressed draft storage, retry-safe sync, 24-hour auto-expiry, and a 1-tap button to wipe drafts from shared rural phones.
- **Portable Land Report:** Exports a watermarked pre-check `.geojson` carrying the normalized `EPSG:4326` 6-decimal land boundary for buyers, a printable A4 summary PDF, and trilingual WhatsApp-shareable fix guidance.

### 2. Supply & Forest Watch (`/watch`) — Authenticated Workspace
Built for SME rubber exporters, factory compliance teams, auditors, and forest watchdogs:
- **Forest Map (Default Hero):** Full-width satellite view with auto-refreshing WDPA protected-reserve overlays, decluttered reserve labels, 3 directly measured headline sustainability metrics, and async multi-plot batch auditing (`<= 50` plots).
- **Live Rainforest Watchdog Sweep:** Ranks encroachment and post-2020 clearing alerts with 1-click WhatsApp alerts and anonymized Forest Department / RDD incident reports (zero personal farmer PII).
- **Visual 2020 vs. Today Comparison:** Cloud-masked 6-month Sentinel-2 (`10m`) median composites via Google Earth Engine (persisted as non-expiring inline thumbnails), paired with optional RAM-only field/drone canopy photo review.
- **Volume Checks & Annual Ledger:** RRISL 3-zone annualized yield checks (`<= 1,500` / `1,500–2,500` / `> 2,500 kg/ha/yr`) adjusted for product Natural Rubber Content (`BOM %`) and harvest window, plus a Firestore-backed cumulative annual plot ledger.
- **Human Sign-Off & EU TRACES NT v3.0 Export:** Export stays locked until unresolved RED/AMBER flags are cleared and a human compliance officer completes first-person attestations, generating a validated TRACES NT v3.0 `.geojson` (`EPSG:4326`, 6 decimals, `<= 25 MB`, HS `4011`/`4013` `NAR`), a tamper-proof verification seal (`SHA-256`), and a printable Signed Compliance Audit Report PDF. Signed `APPROVED` groups are strictly immutable and include a 1-click **Duplicate as new draft** shortcut.

### 3. Embedded Action Assistant (`Atlas`) — Google ADK `LlmAgent`
Embedded directly into both `/check` and `/watch` behind `ATLAS_MODE=agent|legacy`:
- **Google ADK `LlmAgent` with 42 Request-Bound Tools:** `25` Forest Watch tools and `19` Plot Check tools (`2` shared: `search_eudr_rules` and `read_attachments`), max 5 tool calls per turn, live SSE streaming with real-time step chips, proactive group opener, and `"Ask about this plot"` focus.
- **Voice, Messy Multimodal Intake & Client Action Executor:** Multilingual voice capture (`EN`, `SI`, `TA`, Singlish, Tanglish) with early SSE transcripts and live mic-volume meter, up to 6 RAM-only attachments per turn (deeds, permits, EXIF GPS photos labelled `"please confirm"`, handwritten supplier lists, and deterministic CSV/GeoJSON/KML chat imports), plus a browser action executor (`<= 6` round-trips) and inline Yes/No confirmation cards for draft mutations.
- **Cited EUDR Knowledge Base:** On-demand read-only SQLite FTS5 search (`eudr_kb_fts`) over the EU EUDR User Guide v3.0.
- **Strict Safety Wall:** Zero tools exist to sign off batches, trigger EU TRACES export, soften/override deterministic RED/AMBER verdicts, confirm replanting, mutate signed `APPROVED` groups, or invent GPS/plot boundaries — enforced both by tool absence and server hard-block policy gates.

---

## Architecture & Tech Stack

```mermaid
flowchart TD
    subgraph CLIENT["1. Client Web App & Mobile PWA (Firebase App Hosting - Next.js + Tailwind v4 + Leaflet)"]
        T1["Tab 1: Plot Check (/check) - Zero Login, EN/SI/TA, GPS & Walk, Offline IndexedDB"]
        T2["Tab 2: Forest Watch (/watch) - Firebase Auth, WDPA Map, Batch <=50, RRISL Volume, TRACES Export"]
        AT["Embedded Assistant (Atlas) - SSE Live Step Chips, Client Action Executor, Voice & 6-File Intake"]
    end

    subgraph GW["2. FastAPI API, Security & Privacy Boundary (Google Cloud Run asia-south1)"]
        SEC["Firebase JWT Isolation | RAM-Only io.BytesIO Media Parser | Sri Lanka NIC/Phone PII Masking | Hard-Block Policy Gate | Rate Limits"]
    end

    subgraph DET["3A. Deterministic Compliance & GIS Engine (Python - Zero LLM Math)"]
        GEO["Shapely + PyProj (EPSG:4326 6-dec, >=0.1 ha, >4 ha polygon, A-R-P, XXE-safe CSV/GeoJSON/KML, RAM EXIF GPS)"]
        STR["Local GIS STRtree (<5 ms): HDX ADM4 + WDPA Protected Reserves & 3 km Buffer"]
        VER["8-Case Verdict Decision Table (EUDR_SL_RUBBER_2026.json) + RRISL 3-Zone Yield + SHA-256 Audit Seal"]
    end

    subgraph AI["3B. Google ADK LlmAgent & Gemini Plane"]
        ADK["Google ADK LlmAgent (Atlas) - Max 5 Tool Calls/Turn, 42 ADK Tools (25 Watch, 19 Check, 2 Shared)"]
        GEM["Gemini Multimodal Gateway (.env Config) - RAM-Only EN/SI/TA Deed OCR, Voice Transcription, Field Canopy Review"]
        SAFE["Absolute Safety Wall: Zero Tools for Sign-Off, TRACES Export, Verdict Override, Confirming Replanting, or Inventing GPS"]
    end

    subgraph DATA["4. Satellite Imagery, Multi-Tenant Persistence & Reference Data"]
        GEE["Google Earth Engine (JRC/GFC2020/V4, Hansen/UMD, RADD, Sentinel-2 10m 2020 vs Today)"]
        FS["Cloud Firestore (Tenant-Isolated firestore.rules, Immutable Signed APPROVED Batches, 6h Satellite Cache)"]
        KB["SQLite FTS5 Read-Only KB (EU EUDR User Guide v3.0 - On-Demand Citations)"]
        GIS["Runtime GIS Archives (Private GCS -> RAM: HDX ADM4 & WDPA, Never Committed to Git)"]
    end

    T1 --> SEC
    T2 --> SEC
    AT <-->|"HTTPS JSON + SSE + Action Results"| SEC
    SEC --> GEO
    SEC --> STR
    SEC --> VER
    SEC <--> ADK
    ADK <--> GEM
    ADK ==>|"Atlas calls the engine as tools (42 ADK tools)"| VER
    ADK -.->|"Enforced Boundary"| SAFE
    VER <--> GEE
    VER <--> FS
    STR --> GIS
    ADK -->|"search_eudr_rules"| KB
```

| Layer | Technology |
|---|---|
| **Frontend (Web + Mobile PWA)** | Next.js App Router, TypeScript, Tailwind CSS v4 (locked daylight tokens), Leaflet, IndexedDB |
| **Backend API & Orchestration** | FastAPI (Python 3.12), Google ADK (`LlmAgent` + 42 tools + 3-level audit pipeline), Shapely (`STRtree`) + PyProj (`WGS84`) |
| **AI Models (Externally Configured)** | Gemini API (`gemini-3.8-flash` configured via `.env` / Cloud Run env vars; never hardcoded in code) |
| **Satellite & GIS Data** | Google Earth Engine (`JRC/GFC2020/V4`, Hansen/UMD, RADD, cloud-masked Sentinel-2 `10m`) behind pluggable `SatelliteProvider`, local HDX ADM4 & WDPA Sri Lanka `STRtree` |
| **Auth, Storage & Search** | Firebase Authentication, Cloud Firestore (tenant-isolated with `firestore.rules`), read-only SQLite FTS5 (`eudr_kb_fts`) |
| **Hosting** | Firebase App Hosting (Frontend) + Google Cloud Run `asia-south1` (Backend) |

### Responsible AI & Privacy Guardrails
- **100% Deterministic Compliance Logic:** Python executes all geometry math, `A-R-P` conversion, HDX/WDPA intersections, RRISL yield checks, and the 8-case Verdict Decision Table (`backend/rule_packs/EUDR_SL_RUBBER_2026.json`). Atlas calls the deterministic engine as tools and explains locked verdicts in plain language.
- **Zero Raw Image or Audio Persistence:** Deed, permit, voice, and field photos are processed strictly in RAM (`io.BytesIO`) and discarded immediately in `finally:` blocks.
- **PII Masking & PDPA (2022) Alignment:** Sri Lankan 9-digit/12-digit NICs and phone numbers are masked across API responses, SSE delta streams, traces, and logs.
- **Multi-Tenant Isolation:** Server-verified Firebase JWTs and Firestore Security Rules block all cross-tenant access; signed `APPROVED` batches remain immutable.

---

## Local Development Setup

### Prerequisites
- Python `3.12+`
- Node.js `20+` and `pnpm` `9+`
- Firebase project (Auth + Cloud Firestore)
- Google Earth Engine access (`GEE_PROJECT_ID`)
- Local Sri Lanka HDX ADM4 & WDPA archives (not tracked in git due to WDPA non-redistribution terms)

### 1. Enable Shared Git Hooks
```bash
git config core.hooksPath .githooks
```

### 2. Configure Environment Variables
Copy `.env.example` to git-ignored `.env` (repo root) and `frontend/.env.local` and fill in your local values. Never commit `.env*` files or service-account JSON keys.

### 3. Prepare Local GIS Reference Data (Git-Ignored)
Download Sri Lanka ADM4 boundaries from [HDX (`cod-ab-lka`)](https://data.humdata.org/dataset/cod-ab-lka) and Sri Lanka protected areas from [Protected Planet (WDPA)](https://www.protectedplanet.net/country/LKA) into a folder outside the repository, then run:
```bash
python scripts/fetch_gis_data.py --source "/path/to/GIS Data"
```

### 4. Install Dependencies
```bash
# Backend (Python 3.12+)
python -m venv .venv
# macOS/Linux: source .venv/bin/activate
# Windows PowerShell: .\.venv\Scripts\Activate.ps1
pip install -r backend/requirements.txt -r backend/requirements-dev.txt

# Frontend (Node 20+ & pnpm 9+)
pnpm --dir frontend install
```

### 5. Run the App Locally
Start the backend and frontend in two terminals from the repository root:

```bash
# Terminal 1 - FastAPI backend (http://127.0.0.1:8000)
uvicorn app.main:app --app-dir backend --reload --host 127.0.0.1 --port 8000

# Terminal 2 - Next.js frontend (http://localhost:3000)
pnpm --dir frontend dev
```

Open `http://localhost:3000` (Plot Check is at `/check`, Forest Watch is at `/watch`, and API docs are at `http://127.0.0.1:8000/docs`).
*(To run the full test and benchmark suite without external cloud credentials, use `AUTH_MODE=test` as shown below.)*

### 6. Run Tests & Checks (`192` Automated Tests)
```bash
# Backend lint + 132 automated tests (including 50-plot benchmark, verdict table, ADK agent, PII masking & tenant isolation)
ruff check backend
AUTH_MODE=test pytest backend/tests

# Frontend lint, typecheck, 60 automated tests & production build
pnpm --dir frontend lint
pnpm --dir frontend typecheck
pnpm --dir frontend test
pnpm --dir frontend build
```

---

## 50-Plot Sri Lankan Ground-Truth Evaluation Benchmark

Runnable directly in this repository via `AUTH_MODE=test pytest backend/tests/test_benchmark_50_plots.py` or `python scripts/run_benchmark.py`, and exposed via `GET /api/v1/system/benchmark` (`backend/app/domain/benchmark_suite.py` & `backend/app/data/benchmark_scorecard.json`):

| Verification Suite | Scope | Status |
|---|---|---|
| **50-Plot Sri Lankan Benchmark** | 50 traced locations across Sri Lankan rubber & rainforest districts verifying deterministic verdicts, WDPA encroachment, replanting review, and A-R-P math | Passing (`backend/tests/test_benchmark_50_plots.py`) |
| **Backend Automated Suite** | Rule pack, HDX/WDPA `STRtree`, GEE provider, 25+ Atlas ADK `LlmAgent` cases, SSE streaming, NIC/phone masking, HMAC continuation tokens & cross-tenant isolation | `132 / 132` passing (`pytest backend/tests`) |
| **Frontend Automated Suite** | Website pages, Plot Check, Forest Watch, Atlas streaming/executor, GPS fallback, i18n parity (`EN`/`SI`/`TA`), and QA regression scripts | `60 / 60` passing (`pnpm --dir frontend test`) |

---

## Live Demo & Reviewer Access

- **Live Web App:** https://canopied-preview--modified-voyage-424305-b9.asia-east1.hosted.app
- **Tab 1 — Plot Check (`/check`):** Open access — **no login required**. Works on desktop and mobile PWA in English, Sinhala, and Tamil.
- **Tab 2 — Forest Watch (`/watch`):** Sign in with our pre-seeded reviewer demo account (already loaded with Sinharaja clean plots and Dodangoda mixed plots):
  - **Email:** `canopiedmailer@gmail.com`
  - **Password:** `153@#Qwe`
  - *(You can also register any fresh email in seconds for your own isolated workspace, or click **Load sample group**.)*
- **Ready-to-Upload Demo CSV:** Download [`demo-data/dodangoda-clean-0-overlaps.csv`](demo-data/dodangoda-clean-0-overlaps.csv) (5 clean Dodangoda smallholder plots with zero protected-forest overlaps and valid 7-part RDD permits) and upload it via **Forest Watch -> Upload plots** (or attach it directly in **Atlas chat** to test deterministic chat import + Yes/No confirmation cards!).
- **Complete Feature Guide:** [docs/FEATURES.md](docs/FEATURES.md)

---

## Data & Imagery Attributions

- **Satellite Basemap:** Esri, Maxar, Earthstar Geographics, and the GIS User Community; OpenStreetMap contributors.
- **Forest & Deforestation Baselines:** EU Joint Research Centre (`JRC/GFC2020/V4`), University of Maryland / Hansen Global Forest Change, Wageningen University RADD radar alerts, Copernicus Sentinel-2 (`10m`) via Google Earth Engine.
- **Protected Areas:** UNEP-WCMC and IUCN, Protected Planet (WDPA) — loaded locally at runtime, not redistributed in this repository.
- **Administrative Boundaries:** OCHA / Survey Department of Sri Lanka via HDX (`cod-ab-lka`, CC BY-IGO).
- **Agronomic Reference Benchmarks:** Rubber Research Institute of Sri Lanka (RRISL).
