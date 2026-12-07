# Canopied

**Keep Sri Lanka's rainforests standing, starting with forest-free rubber.**

Canopied is a rainforest-first geospatial verification and EUDR due-diligence platform built for Sri Lanka's natural rubber supply chain. It helps rural smallholders, village collectors, SME exporters, third-party auditors, and forest watchdogs detect protected-forest encroachment and post-31 December 2020 deforestation *before* rubber is purchased — while protecting legitimate smallholders from false-positive bans during normal 30-year rubber replanting.

---

## Core Workflows

### 1. Forest-Safe Plot Check (`/check`) — Zero Login, Mobile PWA (`EN | සිංහල | தமிழ்`)
Built for smallholder rubber farmers, village collectors, and field officers on rural smartphones:
- **Location Capture:** 1-tap GPS (`<= 4 ha`), interactive boundary drawing on Esri satellite imagery (`Leaflet-Geoman`), or `.kml` / `.geojson` upload with geodesic area calculation (`A-R-P` and hectares).
- **Zero-Retention Document Intake:** Reads Sinhala, Tamil, English, or mixed paper deeds and RDD planting permits in server RAM (`io.BytesIO`), masking Sri Lankan NICs and phone numbers automatically.
- **3-Tier Legality Support:** Supports full deed + permit, permit only, and undivided/inherited family land (generating a printable trilingual Form `RC123` + Grama Niladhari land confirmation checklist).
- **Offline-First Field Queue:** Installable mobile PWA with `IndexedDB` compressed draft storage, retry-safe sync, 24-hour auto-expiry, and a 1-tap button to wipe drafts from shared rural phones.
- **Portable Land Report:** Exports a watermarked pre-check `.geojson` and trilingual WhatsApp-shareable fix guidance.

### 2. Supply & Forest Watch (`/watch`) — Authenticated Workspace
Built for SME rubber exporters, factory compliance teams, auditors, and forest watchdogs:
- **Forest Map (Default Hero):** Full-width satellite view with WDPA protected-reserve overlays, 3 directly measured headline sustainability metrics, and async multi-plot batch auditing (`<= 50` plots).
- **Live Rainforest Watchdog Sweep:** Ranks encroachment and post-2020 clearing alerts with 1-click WhatsApp alerts and anonymized incident reports (zero personal data).
- **Visual 2020 vs. Today Comparison:** 6-month cloud-masked Sentinel-2 median composites via Google Earth Engine, paired with optional RAM-only field/drone canopy photo review.
- **Volume Checks & Annual Ledger:** RRISL 3-zone annualized yield checks (`<= 1,500` / `1,500–2,500` / `> 2,500 kg/ha/yr`) adjusted for product Natural Rubber Content (`BOM %`) and harvest window, plus a Firestore-backed cumulative annual plot ledger.
- **Human Sign-Off & EU TRACES NT v3.0 Export:** Export stays locked until unresolved RED/AMBER flags are cleared and a human compliance officer completes first-person attestations, generating a validated TRACES NT v3.0 `.geojson` (`EPSG:4326`, 6 decimals, `<= 25 MB`, HS `4011`/`4013` `NAR`) and a SHA-256 tamper-evident audit dossier.

### 3. Embedded Action Assistant (`Atlas`)
Embedded directly into the workflow (Speak-or-Snap intake bar on `/check`; Map Command Bar and Docked Inspector Rail on `/watch`) with a cited EU EUDR User Guide v3.0 FTS5 knowledge base. Hard-blocked server-side from inventing GPS coordinates, softening deterministic RED/AMBER verdicts, or executing sign-off/export.

---

## Architecture & Tech Stack

| Layer | Technology |
|---|---|
| **Frontend (Web + Mobile PWA)** | Next.js App Router, TypeScript, Tailwind CSS v4 (locked daylight tokens), Leaflet + Leaflet-Geoman, IndexedDB |
| **Backend API & Orchestration** | FastAPI (Python 3.12), Google ADK 3-level pipeline, Shapely (`STRtree`) + PyProj (`WGS84`) |
| **Satellite & GIS Data** | Google Earth Engine (`JRC/GFC2020/V4`, Hansen/UMD, cloud-masked Sentinel-2) behind pluggable `SatelliteProvider`, local HDX ADM4 & WDPA Sri Lanka `STRtree` |
| **Auth, Storage & Search** | Firebase Authentication, Cloud Firestore (tenant-isolated with `firestore.rules`), read-only SQLite FTS5 (`eudr_kb_fts`) |
| **Hosting** | Firebase App Hosting (Frontend) + Google Cloud Run `asia-south1` (Backend) |

### Responsible AI & Privacy Guardrails
- **100% Deterministic Compliance Logic:** Python executes all geometry math, `A-R-P` conversion, HDX/WDPA intersections, RRISL yield checks, and the 8-case Verdict Decision Table (`backend/rule_packs/EUDR_SL_RUBBER_2026.json`). Language models only extract draft fields (marked for user verification) and explain locked verdicts.
- **Zero Raw Image Persistence:** Deed, permit, and field photos are processed strictly in RAM (`io.BytesIO`) and discarded immediately in `finally:` blocks.
- **PII Masking & PDPA (2022) Alignment:** Sri Lankan 9-digit/12-digit NICs and phone numbers are masked before responses or logs; production/demo AI calls run on a billed Google Cloud project.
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
Copy `.env.example` to git-ignored `backend/.env` and `frontend/.env.local` and fill in your local dev values. Never commit `.env*` files or service-account JSON keys.

### 3. Prepare Local GIS Reference Data (Git-Ignored)
Download Sri Lanka ADM4 boundaries from [HDX (`cod-ab-lka`)](https://data.humdata.org/dataset/cod-ab-lka) and Sri Lanka protected areas from [Protected Planet (WDPA)](https://www.protectedplanet.net/country/LKA) into a folder outside the repository, then run:
```bash
python scripts/fetch_gis_data.py --source "/path/to/GIS Data"
```

### 4. Run Tests & Checks
```bash
# Backend guard & unit tests
AUTH_MODE=test pytest backend/tests
ruff check backend

# Frontend (once scaffolded)
pnpm --dir frontend lint
pnpm --dir frontend typecheck
pnpm --dir frontend build
```

---

## 50-Plot Sri Lankan Ground-Truth Evaluation Benchmark

Evaluated on 50 real traced Sri Lankan geographic locations paired with anonymized permit patterns and PII-free photographed synthetic deed fixtures (published via `GET /api/v1/system/benchmark`):

| Metric | Target | Result |
|---|---|---|
| Deforestation / Encroachment Recall | 100% | *Pending benchmark run (Issue #12)* |
| Deterministic Math & Verdict Error Rate | 0% | *Pending benchmark run (Issue #12)* |
| NIC / Phone PII Leakage | 0% | *Pending benchmark run (Issue #12)* |
| Cross-Tenant Isolation Pass Rate | 100% | *Pending benchmark run (Issue #12)* |

---

## Live Demo & Reviewer Access

- **Live Web App:** *TBD (deployed on Day 3)*
- **Tab 1 (`/check`):** Open access — no login required.
- **Tab 2 (`/watch`):** Sign in with the pre-seeded test account (or register a fresh isolated workspace):
  - **Email:** *TBD (added before launch)*
  - **Password:** *TBD (added before launch)*

---

## Data & Imagery Attributions

- **Satellite Basemap:** Esri, Maxar, Earthstar Geographics, and the GIS User Community; OpenStreetMap contributors.
- **Forest & Deforestation Baselines:** EU Joint Research Centre (`JRC/GFC2020/V4`), University of Maryland / Hansen Global Forest Change, Copernicus Sentinel-2 via Google Earth Engine.
- **Protected Areas:** UNEP-WCMC and IUCN, Protected Planet (WDPA) — loaded locally at runtime, not redistributed in this repository.
- **Administrative Boundaries:** OCHA / Survey Department of Sri Lanka via HDX (`cod-ab-lka`, CC BY-IGO).
- **Agronomic Reference Benchmarks:** Rubber Research Institute of Sri Lanka (RRISL).
