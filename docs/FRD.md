# Functional Requirements Document (FRD) - Phase 1 MVP
**Product:** `Canopied` *(configurable via `NEXT_PUBLIC_APP_NAME` / `APP_NAME`)*  
**Embedded Action Assistant:** `Atlas` *(configurable via `NEXT_PUBLIC_ASSISTANT_NAME` / `ASSISTANT_NAME`)*  
**Version:** 1.1 (Pre-Build Hardened Lock)  
**Date:** 7 December 2026  
**Target Delivery:** 10 December 2026 (23:59) | **Feature Freeze:** 10 December 2026 (12:00 PM)  
**Active Compliance Rule-Pack:** `EUDR_SL_RUBBER_2026` *(extensible to Phase 2/3 multi-law packs)*  
**Document Precedence Rule:** `AGENTS.md hard rules > docs/product-decisions.md > docs/FRD.md > .agents/skills/ui-standards/SKILL.md`

---

## 1. Product Overview & Forest-First Positioning

### 1.1 Purpose & Core Cause-and-Effect Chain
Sri Lanka's natural rubber grows directly adjacent to high-conservation rainforests such as **Sinharaja Rainforest**, **Peak Wilderness**, and **Kanneliya** (wet zone), as well as sensitive dry-zone forest reserves (Monaragala/Ampara). Starting **30 December 2026**, the **European Union Deforestation Regulation (EUDR)** prohibits EU imports of natural rubber and rubber goods linked to post-31 December 2020 deforestation, putting Sri Lanka's EU-bound rubber exports *(industry estimate: USD 300M+ / >95% of Sri Lanka's EUDR-exposed EU trade; verify primary EDB export table before demo video)* and rural rubber smallholder families *(industry estimate: ~75,000 to 200,000 households depending on active vs. registered census; verify primary RDD figure before demo video)* at risk.

- **Core Purpose (Sustainability First):** Keep Sri Lanka's rubber supply chain **forest-free** by detecting rainforest clearing and reserve encroachment *before* rubber is purchased, while protecting legitimate rural smallholders from wrongful deforestation bans during normal 30-year rubber replanting.
- **Adoption Lever (Why Real Communities Will Use It):** The **30 December 2026** EU enforcement deadline removes the financial incentive to clear forest and compels Sri Lankan SME exporters and village collectors to verify plots before buying latex.
- **Compliance Output (The Automatic Receipt):** Once plots are verified forest-free and reviewed by a human compliance officer, the EU TRACES NT v3.0 GeoJSON and SHA-256 Audit Dossier generate automatically at the end.

### 1.2 Configurable Naming, Tagline & Entry Routes (Hard Engineering Requirement)
Neither the product name, tagline, nor assistant name may be hardcoded across UI components, prompts, or exports.
- Frontend config (`src/config/brand.ts`): reads `NEXT_PUBLIC_APP_NAME` (default: `Canopied`), `NEXT_PUBLIC_ASSISTANT_NAME` (default: `Atlas`), and `NEXT_PUBLIC_TAGLINE` (default: `"Keep Sri Lanka's rainforests standing, starting with forest-free rubber."`).
- Backend config (`app/core/config.py`): reads `APP_NAME` (default: `Canopied`) and `ASSISTANT_NAME` (default: `Atlas`).
- **Single-URL 3-Route Structure (Phase 1):**
  - `/` : Clean 1-screen welcome (no marketing bloat or pricing table) displaying the tagline, two clear path cards (`Forest-Safe Plot Check` to `/check`, `Supply & Forest Watch` to `/watch`), and a quiet `How it works & accuracy` trigger.
  - `/check` : Tab 1 (open, zero login, installable mobile PWA).
  - `/watch` : Tab 2 (Firebase Auth protected, desktop-first with responsive mobile layout).

### 1.3 Three Directly Measured Headline Sustainability Metrics
The primary workspace leads with **three directly measured metrics** (computed deterministically from Google Earth Engine + WDPA + Shapely; no rough carbon guesses on the headline):
1. **Forest-free land verified (`ha`)** : total mapped hectares passing deterministic post-31 Dec 2020 satellite and protected-forest screening.
2. **Forest clearing found (`ha` & `km` to nearest reserve)** : exact hectares flagged inside or encroaching on protected forest reserves or showing unverified post-2020 forest clearing.
3. **Farmers kept selling (`# replanting confirmed`)** : compliant smallholders protected from blind open-map red flags via verified `RP` replanting evidence and human review.

*(Optional secondary tooltip only: where an officer inspects a flagged clearing detail, an explicitly labeled **"Illustrative Biomass Note"** may reference IPCC 2019 Refinement Vol. 4 Ch. 4 Table 4.7 tropical Asia natural forest ranges, never presented as a measured headline KPI.)*

---

## 2. Regulatory, Agronomic & Mathematical Constants (Citations & Verification Status)

Every deterministic rule and threshold in `Canopied` is pinned to its source below. Secondary industry context figures are explicitly tagged as **Industry Estimate (Verify Before Demo Video)** so no unverified stat is overclaimed:

| Constant / Rule | Exact Value Used in Code | Source & Verification Status |
|---|---|---|
| **EUDR Enforcement Dates** | Large & medium operators: **30 Dec 2026**; Micro & small enterprises: **30 Jun 2027** | **Verified Primary:** Regulation (EU) 2025/2650 (23 Dec 2025, amending `Reg. (EU) 2023/1115` & `Reg. (EU) 2024/3234`) |
| **Deforestation Cutoff Date** | **31 December 2020** (unchanged across all amendments; zero carbon-offset exceptions) | **Verified Primary:** Regulation (EU) 2023/1115, Art. 2(13) & Art. 3(a) |
| **FAO / EUDR Forest Definition** | Land `> 0.5 ha`, trees `> 5 m` tall, canopy cover `> 10%`, **excluding** land predominantly under agricultural use (rubber plantations = agricultural land; rubber-to-rubber replanting != deforestation) | **Verified Primary:** Regulation (EU) 2023/1115, Art. 2(4)-(5); FAO Global Forest Resources Assessment |
| **Sri Lanka Country Risk Tier** | **Low Risk** (eligible for Art. 13 Simplified Due Diligence; geolocation, zero post-2020 deforestation, legality, and zero mixing with standard/high-risk rubber remain mandatory) | **Verified Primary:** Commission Implementing Regulation (EU) 2025/1093 (May 2025); `Reg. (EU) 2023/1115`, Art. 13 |
| **TRACES NT Coordinate System & Precision** | WGS 84 (`EPSG:4326`), `[longitude, latitude]` order, validated/truncated to **6 decimal places** (~10 cm), RFC 7946 GeoJSON, closed rings, zero self-intersections | **Verified Primary:** EU EUDR User Guide for Economic Operators v3.0 (16 Sep 2026), pp. 28, 35 |
| **TRACES NT Plot Area Cutoffs & Silent Trap** | Min plot area: **`0.1 ha`** (~40 perches). **`<= 4.0 ha`**: Point or Polygon allowed (WARNING: blank point area silently defaults to `4.0 ha` in TRACES). **`> 4.0 ha`**: Closed Polygon **mandatory**. | **Verified Primary:** EU EUDR User Guide v3.0, p. 30 |
| **TRACES NT Scale, Country & Record Rules** | Max **`25 MB`** GeoJSON/DDS; max **`1,000` producers/commodity** & **`10,000`/DDS**; separate GeoJSON mandatory per `Country of Production`; **72-hr** Amend/Withdraw window; **5-year** mandatory record retention. | **Verified Primary:** EU EUDR User Guide v3.0, pp. 24, 28, 34, 37-41, 64; `Reg. (EU) 2023/1115`, Art. 12 |
| **TRACES NT Rubber HS Codes & Units** | `Net Mass (kg)` mandatory for rubber (`4001`, `4005`, `4011`, `4013`, `4015`). Supplementary unit **`NAR`** (Number of items) **mandatory** for **HS `4011`** (new pneumatic tires) & **HS `4013`** (inner tubes). | **Verified Primary:** EU EUDR User Guide v3.0, p. 27 & Annex 2, p. 75 |
| **Sri Lanka Rubber Yield Benchmarks (3-Zone Scale)** | National realized field avg: **640-840 kg/ha/yr**; RRISL target: **1,500 kg/ha/yr**; elite clone `RRIC 121` trial peak: **2,513 kg/ha/yr**.<br>• **Green (`PASS`):** `<= 1,500 kg dry NR/ha/yr`<br>• **Amber (`REVIEW`):** `1,500 - 2,500 kg dry NR/ha/yr` *(verify elite clone `RRIC 121` or buffer stock)*<br>• **Red (`BLOCK`):** `> 2,500 kg dry NR/ha/yr` *(exceeds experimental ceiling; review source)* | **Verified Primary (re-verify exact RRISL PDF citation before video):** Rubber Research Institute of Sri Lanka (`rrisl.gov.lk`) National Yield Stats & `RRIC 121` Clone Trials |
| **Product Natural Rubber Content Presets (Editable BOM %)** | `HS 4001` Dry: **`100%`**; `HS 4001` Latex Concentrate: **`60%` DRC**; `HS 4011` Solid Industrial Tire: **`45%`**; `HS 4011` Pneumatic Tire: **`20%`**; `HS 4013` Inner Tube: **`25%`**; `HS 4015` Unlined Glove: **`90%`** / Fabric-Lined: **`55%`**. | Standard ISO/rubber manufacturing DRC & BOM defaults (always editable per factory recipe) |
| **Sri Lankan Deed Extent Math (`A-R-P` to `ha`)** | `1 Acre = 0.40468564224 ha` (`4,046.8564224 m^2`); `1 Rood = 0.25 Acre = 0.10117141056 ha`; `1 Perch = 1/160 Acre = 0.002529285264 ha`. GPS-vs-Deed match tolerance: `<=15%` Green, `15%-30%` Amber, `>30%` Red. | **Verified Primary:** Exact International Imperial-to-Metric Survey Identity |
| **Sri Lanka RDD Permit Pattern** | Regex: `^(?P<year>\d{4})/(?P<cycle>\d+)/(?P<type>NP\|RP)/(?P<range>\d+)/(?P<class>S\|E)/(?P<district>[A-Z]{2})/(?P<serial>\d+)$` (`NP` = New Planting, `RP` = Replanting, `S` = Smallholder, `E` = Estate). | **Observed Pattern:** Audited across 5 public Sri Lanka RDD regional lists (schema validation ONLY; zero citizen PDFs bundled in app) |
| **Sri Lanka NIC & Phone Redaction Format** | Legacy 9-digit + letter: `\b\d{9}[VvXx]\b` -> `85*****67V`; Modern 12-digit: `\b(?:19\|20)\d{10}\b` -> `1985******78`; Phone: `\b(?:\+94\|0)7\d{8}\b` -> `07******89`. | **Verified Primary:** Department for Registration of Persons (`drp.gov.lk`) Smart NIC Specification |
| **Industry Defect & False-Positive Context** | Open global forest maps falsely flagged **>97%** of compliant rubber replanting plots in **Thai rubber** (*LiveEO Sri Trang case study*); industry audits report **>75%** of supplier GeoJSONs contain defects (*SystemEarth*). | **Industry Estimate / Case Study (cite as Thai rubber / industry benchmark, never claim as SL-specific measurement)** |
| **Illustrative Tropical Forest Biomass (Secondary Tooltip Only)** | Asian tropical rainforest old-growth above-ground biomass default ~250-350 tonnes d.m./ha (broad uncertainty; young secondary `<=20 yr` from ~45 tonnes d.m./ha). | **Verified Primary:** 2019 Refinement to 2006 IPCC Guidelines, Vol. 4, Ch. 4, Table 4.7 |

---

## 3. User Roles, Security, Privacy, Data Licences & Quality Bar

### 3.1 Phase 1 User Groups & Clear Tab Routing

| Tab & Label | Who Should Use This Tab | Access Method | Allowed Actions | Hard Restrictions |
|---|---|---|---|---|
| **Tab 1: `Forest-Safe Plot Check` (`/check`)** *(Subtitle: "For farmers, collectors & field officers. Check one plot.")* | • Smallholder rubber farmers<br>• Village collectors (*rubber mudalalis*)<br>• RDD / Survey field officers | **Zero Login** (installable mobile PWA, `EN \| සිංහල \| தமிழ்`, works on personal phones or shared PCs) | Check 1 plot against 2020 forests & nearby reserves, capture GPS/draw corners, save offline (`IndexedDB` w/ delete button), RAM-only deed/permit reading, `Atlas` voice/snap intake, download portable land report (`.geojson` + summary) & Sinhala/Tamil/English fix guidance (`RC123`). | Cannot access Tab 2 factory supply maps, volume checks, or EU exports. Per-IP rate limits apply. Watermarked: **"Pre-check only. Your buyer completes the EU export check."** |
| **Tab 2: `Supply & Forest Watch` (`/watch`)** *(Subtitle: "For exporters, auditors & forest watchdogs. Monitor many plots.")* | • Rubber exporters & factory compliance teams<br>• Third-party auditors (Control Union, SGS)<br>• Conservation NGOs & forest watchdogs | **Firebase Authentication** (Email/Password + optional Google Sign-In; clean login/register UI; pre-seeded reviewer credentials in submission/README, instant new workspace signup) | Isolated workspace (`role='member'`), **Forest map** (default hero), **Scan for forest clearing** (alert feed + WhatsApp / anonymized alert report), **Compare 2020 vs today** visual review + field/drone photo check, **Volume checks** (RRISL + annual per-plot records), **Review and sign off** & **Export for EU (TRACES)**, `Atlas` Map Command Bar. | Cannot read or modify other organizations' workspaces or records; cannot export blocked batches without resolving flags & signing off; cannot reset signed `APPROVED` batches; cannot edit global Rule-Packs or view raw unmasked NICs. |

### 3.2 Security, Privacy, PDPA Compliance & External Data Licences
1. **Server-Side Auth & Multi-Instance Tenant Isolation (Firestore + Security Rules):** Every `/api/v1/workspace/*` endpoint verifies the Firebase ID token via `firebase-admin` on the server (`AUTH_MODE=firebase` in prod/dev; `AUTH_MODE=test` strictly inside automated `pytest` runs). All persistent multi-tenant state (`workspaces`, `batches`, `batch_plots`, `cumulative_ledger`, `api_usage_logs`, and rate-limit/daily-cap counters) lives in **Cloud Firestore** (scoped strictly under `/workspaces/{tenant_uid}/...` with deployed **Firestore Security Rules** denying cross-tenant reads/writes) so data never vanishes or splits across Cloud Run restarts or multiple instances (`--max-instances=2`).
2. **Honest Zero-Image-Retention & Billed Gemini API Privacy (Sri Lanka PDPA 2022):**
   - All uploaded deed, permit, and field/drone photos are read strictly into server **RAM (`io.BytesIO`)**, stripped of NIC/phone PII via regex middleware, and discarded in a `finally:` block. Raw photos are **never written to disk, Firestore, SQLite, or logs**.
   - **Billed API Project Requirement:** Production and demo Gemini API calls MUST run on the **billed Google Cloud project** (not the unpaid free tier) so Google Cloud / Gemini Paid API terms apply (API prompts and images are NOT used to train Google models). If a local developer ever uses an unbilled key, the UI displays a dev banner warning not to upload real personal deeds.
   - **Extracted Personal Data Retention:** On Tab 1 (`/check`), extracted fields (`owner_name`, masked NIC, permit string) are returned to the user's browser and **not stored server-side**. On Tab 2 (`/watch`), uploaded plot metadata (with NICs masked; never raw photos) is stored inside the authenticated tenant's Firestore workspace: unsigned `DRAFT` batches can be deleted anytime via workspace reset, while signed `APPROVED` batches remain append-only in line with EUDR Article 12 retention.
   - **Sri Lanka Personal Data Protection Act (PDPA, Act No. 9 of 2022):** The `How it works & accuracy` modal includes a plain-English **Privacy & Data Processors Notice** citing PDPA 2022 data minimization, purpose limitation, NIC masking, zero raw photo storage, extracted-text retention rules, and every external processor (Firebase Auth & Cloud Firestore, Google Gemini API on billed tier, Google Earth Engine, Esri World Imagery).
3. **Shared-Phone Offline Privacy (`F-02`):** Offline Tab 1 drafts compress images client-side via HTML5 `<canvas>` (`max 1600px`, JPEG `0.78`, `~150-250 KB`) into browser **`IndexedDB`**. Raw photo `Blob`s **auto-purge immediately after sync**, unsynced drafts carry a **24-hour TTL auto-expiry**, and a prominent **`Delete saved plots from this phone`** button clears storage in 1 tap.
4. **External GIS Data Licences (Strict Repo Rule):**
   - **WDPA (Protected Planet):** Protected Planet terms restrict redistribution and commercial use. **`backend/data/` MUST be git-ignored and NEVER committed to the public repository.** Provide `scripts/fetch_gis_data.py` + `backend/data/README.md` instructing local/Docker setup to pull HDX ADM4 (`cod-ab-lka`, CC BY-IGO) and WDPA Sri Lanka (`protectedplanet.net/country/LKA`) locally with mandatory visible attribution (`UNEP-WCMC and IUCN, WDPA`; `OCHA / Survey Dept of Sri Lanka via HDX`).
   - **Esri World Imagery:** Used for visual reference & tracing in non-commercial prototype with permanent visible `Esri, Maxar, Earthstar Geographics, OpenStreetMap, EU JRC, WDPA, HDX` attribution (Phase 2 commercial launch transitions to licensed commercial imagery / MapLibre tiles).
5. **Distributed Rate Limits & Daily Gemini Budget Guard (Firestore-Backed):**
   - Stored in Firestore atomic counters (not process RAM) so limits hold accurately across multiple Cloud Run instances (`--max-instances=2`):
     - Vision OCR & Audio endpoints: **10 req/hour per IP**, max **5 MB**, strict MIME allow-list (`image/jpeg`, `image/png`, `image/webp`, `application/pdf`, `audio/webm`, `audio/mp4`, `audio/wav`).
     - Batch Audit & GEE endpoints: **20 req/hour per IP**, max **50 plots per batch** in Phase 1.
     - `Atlas` Q&A / Command endpoints: **15 req/hour per IP**; strict off-topic refusal guardrail.
   - **Fair Quota Accounting:** Failed upstream AI calls (timeout/5xx) do **not** increment the user's hourly counter.
   - Global daily Gemini call cap (`DAILY_GEMINI_CAP=200` configurable): when hit, deterministic geometry, WDPA rainforest checks, HDX GN checks, and cached/sample scenarios continue working cleanly with a calm notice.
6. **Zero Scraped Citizen Data:** Official RDD regional PDFs are **not** bundled or queried as a citizen database. Live camera RDD QR scanning is deferred to Phase 2 pending a verified RDD QR payload spec.

### 3.3 SOC 2-Level Security, Modular Architecture & Top-Notch Performance Budgets
Every commit must meet senior product-team standards from Commit 1:
1. **SOC 2-Grade Security Controls:**
   - **Server-Side Enforcement & Cross-Tenant Tests:** Every authenticated endpoint re-verifies the Firebase JWT, input types/lengths/allowed values, and record ownership (`tenant_uid`) server-side. Automated `pytest` + Firestore Security Rules tests MUST prove Tenant B cannot read, sign off, export, or reset Tenant A's batches or ledger (extended on every schema change).
   - **Immutable Signed Batches & Least Privilege:** Signed `APPROVED` batches and SHA-256 audit hashes are strictly append-only; `POST /workspace/reset` ONLY clears demo/unsigned `DRAFT` data (never signed batches!). Users can never escalate their own `role` or `enabled_modules_json`. Prompt-injection delimiting wraps all untrusted deed text and voice transcripts.
   - **Pre-Public Security Audit:** Before flipping the repo public on Dec 10, run `gitleaks` (full git history), `pnpm audit`, `pip-audit`, verify zero open sign-in redirects, strict CORS allow-list, and security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`).
2. **Modular Layer Separation & Single AI Gateway:**
   - Frontend UI (`src/components/`, reusable primitives: Button, Input, Card, Badge, Modal, Drawer, BottomSheet, Skeleton, EmptyState, Toast) -> Shared UI-free typed client/domain helpers (`src/lib/`) -> FastAPI Routes (`app/api/`) -> Deterministic Rule-Pack Engine (`app/domain/` + `rule_packs/`) -> Data Access (`app/db/firestore_repo.py` + read-only `app/db/kb_fts.py`) -> Single Centralized Gateways (`app/services/ai_gateway.py` & `app/services/satellite_gateway.py`).
   - Minimal justified dependencies with pinned versions; zero dead code, commented-out blocks, or placeholder `TODO`s in shipped paths.
3. **Top-Notch Performance & Reliability Budgets (Verified on Day 3 Before Freeze):**
   - **Frontend & Mobile PWA Speed (Core Web Vitals):** **LCP <= 2.0 s** (desktop) and **<= 2.5 s** (throttled mobile 4G), **INP <= 200 ms**, **CLS <= 0.05**, Lighthouse **Performance / Accessibility / Best Practices >= 90** across `/`, `/check`, and `/watch`. Dynamically lazy-load heavy map modules (`Leaflet` / `Leaflet-Geoman`, `ssr: false`) and export helpers; use `next/font/google` (`Inter`, `Noto Sans Sinhala`, `Noto Sans Tamil`); tree-shaken `lucide-react` SVGs only; Service Worker app-shell caching for `/check`.
   - **Backend & Spatial GIS Speed:** **p95 < 200 ms** on health/read/ledger endpoints and **< 500 ms** on deterministic validation endpoints. Load HDX ADM4 (14,043 GN polygons) and WDPA (~685 reserves) **once at server startup** into in-memory **`shapely.STRtree`** spatial R-trees so every GN + rainforest check runs in **< 5 ms**. Paginated list endpoints (default 25 rows/page), zero N+1 queries.
   - **AI & Satellite Responsiveness:** Cache GEE results in Firestore `satellite_cache` (repeat/demo lookups **< 50 ms**); run multi-plot GEE checks with **bounded async concurrency** (semaphore of 5 workers) inside non-blocking background jobs (`POST /workspace/batch/audit` + progressive `GET /status`); strict per-call timeouts (Gemini Vision `20 s`, GEE `15 s`) with calm fallbacks; keep **1 warm Cloud Run instance (`asia-south1`)** during demo/judging (`--min-instances=0` during early dev, `--min-instances=1` on Day 3/4).

---

## 4. Complete Phase 1 Functional Specifications (`F-01` to `F-23`)

### 4.1 Tab 1: `Forest-Safe Plot Check` (`/check`, Zero Login, Installable Mobile PWA)
- **`F-01` Location Capture & Portable Land Report:** Three modes: (a) 1-tap browser GPS (`Capture My Location` for `<=4 ha`, graceful manual fallback if GPS permission denied), (b) interactive corner drawing/editing on **Leaflet.js + Leaflet-Geoman** over **Esri World Imagery** (permanent visible Esri/OSM/JRC/WDPA/HDX attribution), (c) upload `.kml` / `.geojson`. Live geodesic area (`pyproj.Geod(ellps="WGS84")`) shown in hectares and `A-R-P` (e.g., `2A 1R 15P (0.95 ha)`). Exports watermarked **Land Report** (`.geojson` + printable summary: *"Pre-check only. Your buyer completes the EU export check."*) stamped with RRISL annual capacity (`1,500 * ha` normal max / `2,500 * ha` ceiling).
- **`F-02` Installable Mobile PWA & Privacy-Safe Offline Rural Draft Queue:** Installable PWA (`app/manifest.ts`, `display: "standalone"`, `start_url: "/check"`, `192x192` & `512x512` maskable icons, `180x180` `apple-touch-icon`, `theme_color`, lightweight Service Worker caching `/check` shell). Note: Android Chrome offers a subtle non-intrusive "Install app" button on `beforeinstallprompt`; iOS Safari shows a quiet manual hint (`Share > Add to Home Screen`). Pairs with `IndexedDB` binary `Blob` queue, `<canvas>` JPEG compression (`~150-250 KB`), rear-camera trigger (`capture="environment"`), `"Save for later (works without internet)"`, `"Upload and check saved plots"` (auto-purging raw photos post-sync, retry-safe on flaky 4G), 24-hr TTL auto-expiry, and 1-tap **`Delete saved plots from this phone`**.
- **`F-03` Zero-Retention Multimodal Deed & Permit Reader:** RAM-only Gemini Vision (`GEMINI_VISION_MODEL` via `.env`, billed GCP project) reads Sinhala, Tamil, English, or mixed deeds/permits -> extracts `acres`, `roods`, `perches`, `district`, `gn_division`, `owner_name`, `permit_number`, `replanting_year`, plus per-field confidence scores (`< 0.80` highlighted for review). Extracted fields display the badge **`Filled by Atlas. Please check.`** and remain fully editable.
- **`F-04` Deterministic `A-R-P` to Hectares Cross-Check:** Pure Python math converts deed `A-R-P` to metric hectares and compares against GPS geodesic area (`<=15%` Green, `15%-30%` Amber, `>30%` Red).
- **`F-05` Ethical RDD Permit Decoder & 4-Way Consistency Check:** Deterministic regex parses voluntarily supplied permit strings (`NP`/`RP`, year, `S`/`E`, district) + optional plain-text RDD Reference ID; checks Owner Name vs. Permit Name, Deed Area vs. GPS Area, Deed District/GN vs. HDX GPS, Permit District vs. GPS. Shows transparent notice that original ID/deed sighting stays with the human buyer and live government lookup awaits an authorized RDD API (Phase 3).
- **`F-06` 3-Tier Undivided / Inherited Land-Title Rescue:** Supports Tier 1 (`Deed and permit`), Tier 2 (`Permit only`), and Tier 3 (`Family land, no deed in my name` -> generates printable Sinhala/Tamil/English **Form `RC123` + Grama Niladhari Land Confirmation Checklist** instead of dead-ending the farmer).
- **`F-07` Strict EU TRACES NT v3.0 Geometry Validator:** Deterministic Shapely/PyProj check & safe auto-repair for `EPSG:4326`, `[lon, lat]` order, 6 decimal places, closed rings, zero self-intersections, min `0.1 ha`, `>4 ha` polygon requirement, and explicit detection of the **blank-point `4 ha` TRACES trap** (Manual p. 30).
- **`F-08` Sri Lanka HDX Grama Niladhari (ADM4) Cross-Check:** Startup-indexed `shapely.STRtree` lookup (`<5 ms`) against 14,043 HDX Sri Lanka District / DS / GN polygons, immediately catching swapped lat/lon (ocean coordinates) and district mismatches.
- **`F-09` WDPA Protected Rainforest Buffer Shield:** Startup-indexed `shapely.STRtree` check (`<5 ms`) against ~685 Sri Lankan WDPA reserves (*Sinharaja, Peak Wilderness, Kanneliya, Knuckles, dry-zone reserves*), rendering reserve overlays on the map, computing exact buffer distance (`km`), and auto-blocking any overlap (**RED**).
- **`F-10` Google Earth Engine Post-2020 Deforestation Check & Cloud-Masked 2020-vs-2026 Composites:** Queries approved **Google Earth Engine (`modified-voyage-424305-b9`)** via pluggable `SatelliteProvider` adapter (`GEESatelliteProvider` + Firestore `satellite_cache` in Phase 1; `GFWCopernicusProvider` plugs into the same interface in Phase 2). Checks `JRC/GFC2020/V4` 10m Dec 31, 2020 forest baseline + UMD/Hansen post-2020 tree-cover loss + RADD alerts. Generates side-by-side **multi-month cloud-masked Sentinel-2 median composites** (`SCL`/`QA60` cloud mask over 6-month windows in 2020 and 2026 so wet-zone monsoon clouds do not blank images!), with a calm fallback message if cloud cover stays >80% or GEE times out (`15 s`).
- **`F-11` 100% Deterministic Verdict Engine & Gemini Explanation Layer:**
  **HARD RULE:** Python executes the complete 8-case Verdict Decision Table from `rule_packs/EUDR_SL_RUBBER_2026.json` deterministically. **Gemini NEVER decides a verdict and can NEVER soften a RED or AMBER verdict into a more lenient status.** Gemini ONLY translates/explains the deterministic verdict in plain Sinhala/Tamil/English and attaches optional photo inspection notes.

  | Case | WDPA Overlap | JRC 2020 Forest | Post-2020 Loss | Permit / Legality Input | Deterministic Verdict | Plain-English UI Label |
  |---|---|---|---|---|---|---|
  | **1** | `True` | Any | Any | Any | **RED** (Hard Block) | `Not ready yet: inside protected forest` |
  | **2** | `False` | `True` | `> 0 ha` | Any (incl. `RP` or no permit) | **RED** (2020 natural forest cleared) | `Not ready yet: forest clearing after 2020` |
  | **3** | `False` | `False` | `> 0 ha` | **No permit** (incl. Tier 3 family land) | **RED** (Unverified post-2020 clearing) | `Not ready yet: permit needed for post-2020 clearing` |
  | **4** | `False` | `False` | `> 0 ha` | **Valid `RP` (Replanting)** matching loss window | **AMBER** (Human visual check required) | `Needs a quick review: replanting` |
  | **5** | `False` | `True` | `0 ha` | **`NP` (New Planting) dated > 2020** | **RED** (Post-2020 forest conversion) | `Not ready yet: new planting on 2020 forest` |
  | **6** | `False` | `False` | `0 ha` | **`NP` dated > 2020** | **GREEN** (Legal expansion on non-forest) | `Forest-free. Ready to keep selling.` |
  | **7** | `False` | Any | `0 ha` | **Pre-2020 `NP`/`RP` (`<=2020`)** + Tier 1/2 valid geometry/GN | **GREEN** (Pre-cutoff rubber, zero clearing) | `Forest-free. Ready to keep selling.` |
  | **8** | `False` | `False` | `0 ha` | **Tier 3 (no deed)** OR **15%-30% deed/GPS area gap** | **AMBER** (Actionable paperwork / trace check) | `Needs a quick review: paperwork or boundary` |

- **`F-18` Plain-Language Trilingual UI, i18n Spec & Singlish/Tanglish Input:**
  - Tab 1 (`/check`) uses static JSON dictionaries `frontend/messages/{en,si,ta}.json` (~45 proofread strings), supports `?lang=en|si|ta` URL query param + local preference persistence, and loads `Noto Sans Sinhala` and `Noto Sans Tamil` via `next/font/google`.
  - Generates printable / WhatsApp-shareable Fix Cards & Form `RC123` checklists in English, Sinhala, or Tamil.
  - **Singlish & Tanglish Support:** Romanized or code-mixed Sinhala/Tamil text or voice sent to `Atlas` is accepted natively by Gemini, which replies clearly in the user's chosen UI language (`EN`/`SI`/`TA`).

### 4.2 Tab 2: `Supply & Forest Watch` (`/watch`, Firebase Auth, Desktop-First)
Structured **Forest map (Default Hero) -> Volume checks -> Export for EU (TRACES)**:

- **`F-12` Forest-First Sustainability Scorecard (3 Directly Measured Metrics):** Top KPI strip showing `Forest-free land verified (ha)`, `Forest clearing found (ha)`, and `Farmers kept selling (replanting confirmed)`, each labeled *"in this batch"* and computed strictly from deterministic plot outputs (with optional IPCC `tCO2e` note strictly behind a secondary tooltip).
- **`F-13` Forest Map Hero, Multi-Plot Async Batch Audit & New-Workspace Empty State:**
  - Full-width Esri Satellite Map showing WDPA protected reserves + all supplier plots color-coded Green / Amber / Red (**always paired with Lucide SVG icons + plain text, never color alone or emoji**).
  - Async non-blocking batch audit (`POST /workspace/batch/audit` + `GET /workspace/batch/{id}/status` with `idempotency_key`) handling `<=50` plots without HTTP timeout; catches duplicate permits, overlapping boundaries, and non-`LK` coordinates.
  - **First-Login Empty State:** A newly registered `/watch` workspace shows a calm welcome card with two clear actions: **`Upload your supplier plots (GeoJSON / CSV)`** or **`Try a sample`** (`Clean batch`, `Near a rainforest`, `Replanted plots`, explicitly tagged as sample data).
- **`F-14` Volume Checks (RRISL 3-Zone Yield, BOM Natural Rubber %, Cumulative Annual Ledger & Tire NAR):**
  - Formula: `Implied Dry NR (kg) = Net Mass (kg) * Natural Rubber Content Ratio`; `Annualized Yield (kg/ha/yr) = Implied Dry NR / (Total Mapped Hectares * (Harvest Days / 365))`.
  - Evaluated deterministically against RRISL zones: Green (`<=1,500`), Amber (`1,500-2,500`, verify `RRIC 121` / buffer stock), Red (`>2,500`, exceeds ceiling).
  - **Cumulative Annual Ledger (Firestore per `tenant_uid`):** Tracks approved dry rubber kg per `permit_code / geometry_hash` across shipments in the same calendar year to catch plot reuse. **`Clear draft & demo records`** only clears demo/unsigned `DRAFT` data behind an *"Are you sure?"* modal (signed `APPROVED` records stay immutable).
- **`F-16` Plot Deep Inspection Modal & Optional Field/Drone Canopy Photo Check:** Clicking any plot opens `Compare 2020 vs today` cloud-masked Sentinel-2 composites, masked deed/permit summary, optional RAM-only field/drone photo inspection (Gemini Vision adds an observation note only; never auto-approves), and explicit human buttons (`Confirm: this is replanting` or `Remove from this shipment`).
- **`F-17` SOC 2 Privacy Firewall, PII Masking & Distributed Quota Enforcement:** Server-side NIC/phone RAM redaction, strict Firebase JWT + Firestore Security Rules tenant isolation, distributed Firestore per-IP rate limits & `DAILY_GEMINI_CAP`, prompt-injection delimiting, CORS allow-list, and PDPA 2022 Privacy Notice.
- **`F-19` Human Sign-Off Gate & Export for EU (TRACES):** Collapsible `Optional EU Customs Details` (`HS 4001/4011/4013/4015`, editable `Natural rubber content (%)`, mandatory `NAR` item count for `HS 4011` & `4013`). `Review and sign off` blocks export until zero unresolved RED/AMBER plots remain, officer checks physical seller ID + original permit sighting + export confirmation, and enters Officer Name. Unlocks validated **EU TRACES NT v3.0 `.geojson`** (`<=25 MB`, 6 decimals) + **`Download audit record (tamper-proof)`** (JSON/printable summary with SHA-256 hash).
- **`F-21` Firebase Authentication & Isolated Tenant Workspaces:** Clean production Sign In / Create Account screens (Email/Password + optional Google Sign-In; pre-seeded reviewer credentials in submission/README, zero hacky demo-bypass buttons). Creates isolated Firestore `/workspaces/{tenant_uid}` on first login.
- **`F-23` Live Rainforest Watchdog Sweep (`Scan for forest clearing`):** Sweeps all active workspace plots against WDPA reserves + GEE/RADD alerts -> outputs ranked alert feed with 1-click **`Share alert on WhatsApp`** (`wa.me` deep link) and **`Share alert report (no personal data)`** (anonymized incident JSON stripping farmer names, NICs, and commercial pricing).

### 4.3 Embedded Action Agent `Atlas` (`F-15`, `F-22`) & System Info / Benchmark (`F-20`)
- **`F-15` Live 3-Level ADK Reasoning Trace (`See how Atlas checked this`):** Transparent step-by-step trace inside the docked Inspector Rail (Tab 2) and expandable drawer (Tab 1) showing Perception extraction, exact deterministic Python/GEE tool outputs + timings, and Explanation/Citation generation.
- **`F-22` Embedded Action Agent `Atlas` (8 Allowed ADK Tools, 3 Hard-Blocked Boundaries):**
  - Zero floating corner chatbot bubble! Uses Lucide SVG icons (`Mic`, `Camera`, `Sparkles`/`Compass`) only (zero emoji).
  - **Tab 1:** Embedded top `"Speak or Snap to Fill"` bar -> fills form fields tagged **`Filled by Atlas. Please check.`** and centers map on HDX GN village centroid (never invents GPS!).
  - **Tab 2:** Embedded top **Map Command Bar** (`"Show plots within 3 km of Sinharaja"`, `"Scan for forest clearing"`, `"Why is Plot 12 flagged?"`) + inline **`Ask Atlas`** buttons on Amber/Red plots opening the **Docked Right Inspector Rail**.
  - **8 Allowed Google ADK Tools:** `parse_attached_document`, `fill_plot_form`, `center_map_on_gn`, `run_plot_audit`, `run_watchdog_sweep`, `filter_workspace_view`, `generate_fix_card`, and **`search_eudr_knowledge_base`** (read-only local SQLite FTS5 Cited Tool-RAG returning verbatim EU Manual v3.0 page & Article citations).
  - **3 Hard-Blocked Actions (Enforced Server-Side):** `Atlas` **NEVER** invents GPS coordinates, **NEVER** makes a RED/AMBER verdict more lenient, and **NEVER** triggers human sign-off or EU TRACES export.
- **`F-20` Automated 50-Plot Sri Lankan Benchmark & `How it works & accuracy` Modal:**
  - Automated `pytest` benchmark across 50 real traced Sri Lankan geographic locations (including 8 touching Sinharaja, clean Kalutara/Kegalle/Ratnapura plots, RP replanting cases, 3x laundering, cumulative reuse, blank-point 4 ha trap, HS 4011 missing NAR, and photographed synthetic deeds) proving Precision, Recall, 0% Math Errors, 0% PII Leakage, and 100% Cross-Tenant Isolation.
  - **`How it works & accuracy` Modal** (single unified info modal across `/`, `/check`, `/watch`): displays active `EUDR_SL_RUBBER_2026` Rule-Pack, live 50-Plot Benchmark results, Privacy & Data Processors Notice (PDPA 2022), and clearly labeled **Phase 2/3 Roadmap Packs**.

### 4.4 Mandatory Testable Acceptance Criteria ("Done When") Matrix
Every GitHub Issue inherits these exact testable gates. A feature is NOT "done" until all its criteria pass automated tests or browser verification:

| Feature(s) | Mandatory "Done When" Acceptance Criteria (Including Edge Cases) |
|---|---|
| **`F-01`, `F-02`** | 1. Phone (`390x844`) captures GPS (`<=4 ha`), draws polygon (`>4 ha`), and parses uploaded `.kml`/`.geojson` with visible Esri/OSM/JRC/WDPA/HDX attribution.<br>2. **Edge case (GPS denied):** Denying browser geolocation shows calm manual map-pin / village search fallback without crashing.<br>3. **Edge case (Offline retry):** Saving 2 offline drafts into `IndexedDB` with network offline, restoring network, failing first sync once, and retrying succeeds without duplicate drafts and deletes raw photo Blobs immediately after sync; `Delete saved plots from this phone` empties `IndexedDB` completely.<br>4. Valid `/manifest.webmanifest` (`display: standalone`, 192/512 icons) and Service Worker register cleanly; iOS manual install hint shown on iOS Safari. |
| **`F-03`, `F-04`, `F-05`, `F-06`** | 1. Messy Sinhala/Tamil/English synthetic deed image returns editable fields tagged `Filled by Atlas. Please check.` with `<0.80` confidence highlighted.<br>2. Zero raw image files written to disk/Firestore; 9-digit and 12-digit NICs masked in response and logs.<br>3. `A-R-P` math unit tests pass to 6 decimals (`1A 2R 20P` -> exact `0.657614 ha`, 0% LLM math).<br>4. Tier 3 (`Family land, no deed in my name`) generates printable Form `RC123` + GN checklist without blocking UI. |
| **`F-07`, `F-08`, `F-09`** | 1. Rejects/flags `>4 ha` point, `<0.1 ha` plot, self-intersecting polygon, and blank-point `4 ha` trap (Manual p. 30).<br>2. **Edge case (Swapped/ocean coordinates):** Passing `(80.1, 6.6)` instead of `(6.6, 80.1)` is caught in `<5 ms` by HDX ADM4 `STRtree` with a plain-English ocean/coordinate-order message.<br>3. Sinharaja polygon overlap returns `wdpa_overlap=True` and deterministic **RED** in `<5 ms`. |
| **`F-10`, `F-11`** | 1. Live GEE returns `JRC/GFC2020/V4` baseline, post-2020 loss, and 6-month cloud-masked 2020 & 2026 Sentinel-2 composite URLs; second lookup hits Firestore cache in `<50 ms`.<br>2. **Edge case (GEE timeout / cloud >80%):** Simulated 15 s GEE timeout returns calm degraded status + deterministic checks (zero 500 crash); high cloud cover displays explicit cloud-fallback note.<br>3. All **8 rows** of the Deterministic Verdict Table pass unit tests in Python; mocked Gemini explanation cannot alter `verdict` field. |
| **`F-12`, `F-13`, `F-16`, `F-23`** | 1. New Tab 2 signup displays empty-state card with Upload + `Try a sample` options.<br>2. Submitting a 20-plot batch returns `202` + `batch_id`, streams progress via `GET /status`, and ignores duplicate `idempotency_key` retries.<br>3. `Scan for forest clearing` ranks WDPA/loss alerts, generates valid `wa.me` URL, and outputs Anonymized Incident JSON with zero names, NICs, or prices.<br>4. Amber field/drone photo upload runs in RAM only and attaches observation note without changing verdict automatically. |
| **`F-14`, `F-19`** | 1. HS `4011` (20% BOM) and HS `4001` (100% BOM) compute exact RRISL annualized yields across Green (`<=1500`), Amber (`1500-2500`), and Red (`>2500`).<br>2. Approving Shipment 1 writes plot kg to Firestore annual ledger; Shipment 2 reusing the same plot beyond `2,500 kg/ha/yr` cumulative flags **RED**.<br>3. HS `4011`/`4013` without `NAR` count blocks export.<br>4. Export endpoints return `403/400` if any RED/AMBER plot is unresolved or human sign-off attestation is missing; signed `APPROVED` batch cannot be deleted by `POST /workspace/reset`. |
| **`F-17`, `F-21`** | 1. **Edge case (Cross-tenant isolation):** Automated test proves Tenant B JWT gets `403`/`404` on Tenant A's batch status, sign-off, export, ledger, and reset; Firestore Security Rules unit test confirms cross-tenant deny.<br>2. **Edge case (Gemini daily cap hit):** When Firestore daily cap reaches `DAILY_GEMINI_CAP`, Gemini endpoints return calm `429` notice while deterministic geometry, HDX, WDPA, and cached lookups stay 100% functional.<br>3. Failed Gemini call does NOT increment user hourly rate-limit counter. |
| **`F-15`, `F-18`, `F-22`** | 1. **Edge case (Sinhala-only & Singlish/Tanglish input):** Typing `"mage idama sinhala deed ekak thiyenawa"` or Sinhala script in `Atlas` returns grounded guidance in matching language with zero UTF-8 corruption; `?lang=si` and `?lang=ta` render full Tab 1 UI in `Noto Sans Sinhala` / `Noto Sans Tamil`.<br>2. `Atlas` calls all 8 allowed tools; server-side test confirms `Atlas` rejects attempts to invent GPS, override RED blocks, or execute sign-off/export.<br>3. `search_eudr_knowledge_base` returns verbatim EU Manual v3.0 page citations from read-only SQLite FTS5. |
| **`F-20`** | 1. Automated 50-plot benchmark runs end-to-end and outputs Precision, Recall, 0% Math Errors, 0% PII Leakage, and 100% Cross-Tenant Isolation into `GET /system/benchmark`.<br>2. `How it works & accuracy` modal renders live benchmark metrics, PDPA 2022 Privacy Notice, and clearly labeled Phase 2/3 roadmap. |

---

## 5. 3-Level Hybrid Google ADK Architecture

```text
[Tab 1 Embedded Atlas Bar / Tab 2 Command Bar & Structured Forms]
                         |
                         v
[FastAPI Gateway: Firebase Auth (Tab 2) + Firestore Rate Limits + RAM-Only PII Redactor]
                         |
                         v
+----------------------------------------------------------------------------+
| GOOGLE ADK ORCHESTRATOR (Streams Live Trace to Docked UI Rail)             |
|                                                                            |
|  LEVEL 1: Perception & Intake Agent (Gemini Vision / Audio, Billed GCP)    |
|    - Reads Sinhala/Tamil/English/Singlish/Tanglish deeds & voice notes     |
|    - Classifies Legality Tier (1/2/3), runs redact_pii(), flags <0.80      |
|                                                                            |
|  LEVEL 2: Deterministic Verification & Verdict Engine (Python, ZERO AI!)   |
|    - validate_traces_geojson | convert_arp_to_ha | decode_rdd_permit       |
|    - check_hdx_gn_division (STRtree) | check_wdpa_protected_forest         |
|    - query_satellite_deforestation (GEESatelliteProvider + Firestore Cache)|
|    - check_batch_overlaps | check_rrisl_yield_and_ledger | check_nar       |
|    - evaluate_deterministic_verdict() -> 8-Case Rule-Pack Decision Table   |
|                                                                            |
|  LEVEL 3: Explanation, Photo Notes & Remediation Agent (Gemini Reasoning)  |
|    - Explains Python's locked verdict in plain EN/SI/TA (NEVER softens!)   |
|    - Optional Amber field/drone canopy photo observation note (RAM-only)   |
|    - Drafts Sinhala/Tamil/English Fix Cards & Form RC123 checklists        |
|    - Atlas Tool-RAG (search_eudr_knowledge_base) cites exact PDF pages     |
+----------------------------------------------------------------------------+
                         |
                         v
[HARD STOP: HUMAN COMPLIANCE OFFICER SIGN-OFF -> TRACES GeoJSON + SHA-256]
```

**Model Configuration (`.env`, Never Hardcoded; Verified via `models.list()` in Hour-0 Smoke Test):**
- `GEMINI_VISION_MODEL=gemini-3.8-flash` *(or `gemini-4-hydrogen`, whichever passes Hour-0 `models.list()` check)*
- `GEMINI_EXPLAINER_MODEL=gemini-3.8-flash` *(optional upgrade: `gemini-4-neon`)*
- `GEMINI_ATLAS_MODEL=gemini-3.5-flash-lite` *(fast low-cost Q&A/filtering)*

---

## 6. Persistent Storage Architecture (Cloud Firestore + Read-Only SQLite FTS5)

### 6.1 Cloud Firestore Collections (Persistent, Multi-Instance Safe, 3-Axis Enterprise ERP Schema)
Designed so scaling from Rubber to Timber, Coffee, Cocoa, NGOs, or Banks requires **zero schema migrations**, and survives Cloud Run restarts and `--max-instances=2` scaling cleanly:

1. **`workspaces/{tenant_uid}`**: `tenant_uid` (Firebase UID), `org_name`, `org_type` (`exporter|auditor|ngo|government`), `role` (`'member'` in Phase 1; Phase 2/3 adds `viewer`, `contributor`, `admin`, `super_admin`), `active_rule_packs` (`["EUDR_SL_RUBBER_2026"]`), `enabled_modules` (`["forest_map","volume_checks","traces_export","watchdog_sweep"]`), `created_at`.
2. **`workspaces/{tenant_uid}/batches/{batch_id}`**: `batch_id`, `idempotency_key` (unique per tenant), `rule_pack_id`, `label`, `is_sample` (bool), `hs_code`, `net_mass_kg`, `commodity_content_ratio`, `harvest_days`, `supplementary_unit_code` (`NAR`|null), `supplementary_unit_value`, `domain_metadata` (map), `status` (`PROCESSING|READY|APPROVED`), `completed_plots`, `total_plots`, `signed_by_name`, `signed_at`, `dossier_sha256`, `created_at`. *(Zero raw photos stored!)*
3. **`workspaces/{tenant_uid}/batches/{batch_id}/plots/{plot_id}`**: `plot_ref`, `geometry_hash`, `geojson_text`, `area_ha`, `district`, `admin_unit`, `permit_code`, `domain_metadata` (map: `permit_type`, `replanting_year`, etc.), `wdpa_overlap`, `nearest_reserve_km`, `nearest_reserve_name`, `baseline_2020_forest`, `post_2020_loss_ha`, `verdict` (`GREEN|AMBER|RED`), `verdict_rule_id`, `officer_override`, `officer_note`, `allocated_commodity_mass_kg`.
4. **`workspaces/{tenant_uid}/annual_ledger/{year}_{plot_key}`**: `year`, `plot_key` (`permit_code` or `geometry_hash`), `total_approved_dry_kg`, `area_ha`, `batch_ids[]`, `updated_at` (atomic Firestore transaction on sign-off).
5. **`satellite_cache/{geometry_hash}`**: `provider` (`GEE` in Phase 1; `GFW_COPERNICUS` in Phase 2), `payload`, `thumb_2020_url`, `thumb_2026_url`, `cloud_pct_2020`, `cloud_pct_2026`, `cached_at`.
6. **`system_telemetry/rate_limits/{bucket_key}` & `api_usage_logs/{log_id}`**: Distributed atomic counters for per-IP hourly quotas and `DAILY_GEMINI_CAP`, plus PII-free latency/token telemetry.

**Firestore Security Rules (`firestore.rules`):** Deployed with the app: client SDKs have **deny-all** direct write access to `batches`/`annual_ledger` (all compliance writes go through authenticated FastAPI `firebase-admin`), and any optional read rule strictly enforces `request.auth != null && request.auth.uid == tenant_uid`.

### 6.2 Read-Only Container SQLite (`app/data/kb_fts.db`)
Baked read-only into the Cloud Run Docker image at build time (reproducible from open EU/RRISL text sources; zero ephemeral write risk!):
- **`eudr_kb_fts` (`VIRTUAL TABLE USING fts5`)**: `doc_source`, `section_ref` (e.g. `EUDR User Guide v3.0, p. 30`), `content`.

### 6.3 Client-Side `IndexedDB` Schema (Tab 1 Offline Queue)
- Store `offline_drafts`: `{ draft_id, created_at, expires_at (created_at + 24h), geometry_geojson, deed_blob_compressed (JPEG <=250 KB), legality_tier, permit_code, district, gn_division, synced: boolean, retry_count: number }`.
- On successful sync: `deed_blob_compressed` is deleted immediately (`null`).

### 6.4 Pluggable Rule-Pack (`rule_packs/EUDR_SL_RUBBER_2026.json`)
Holds: `cutoff_date: "2020-12-31"`, `country_iso: "LK"`, `risk_tier: "LOW"`, `min_area_ha: 0.1`, `polygon_threshold_ha: 4.0`, `decimal_precision: 6`, `max_file_mb: 25`, `max_producers_commodity: 1000`, `max_producers_dds: 10000`, `rrisl_yield_green_max: 1500`, `rrisl_yield_amber_max: 2500`, `hs_nar_required: ["4011", "4013"]`, `bom_presets`, `permit_regex`, and the complete **8-case `verdict_decision_table`**.

---

## 7. Backend REST API Contract (FastAPI `/api/v1/`)

| Endpoint | Auth & Rate Limit | Request | Response |
|---|---|---|---|
| `GET /health` | Open | None | `{ status, active_rule_pack, satellite_provider, gemini_model, firestore_ok, gis_loaded }` |
| `POST /plot/intake-document` | Open, `10/hr IP`, `<=5 MB` | `multipart/form-data` (`image/pdf`, optional `audio`) | Extracted fields (NIC masked), confidence scores, `legality_tier`, GN centroid coords (`RAM-only`, raw file discarded) |
| `POST /plot/audit` | Open, `20/hr IP` | `{ geometry, deed_arp?, permit_code?, legality_tier, language }` | Deterministic verdict + Rule-ID, GEE cloud-masked 2020-vs-2026 composites, WDPA reserve check, RRISL max annual kg cap, trilingual Fix Card / `RC123` checklist, live trace steps |
| `POST /atlas/assist` | Open (Tab 1) / Firebase (Tab 2), `15/hr IP` | `{ message?, audio?, active_tab, screen_context_json, language }` | `{ reply_text, citations[], ui_actions[] }` (`FILL_FORM`, `CENTER_MAP`, `FILTER_VIEW`, `RUN_AUDIT`; server-blocked from GPS invention, verdict softening, or sign-off/export) |
| `POST /workspace/batch/audit` | **Firebase JWT**, `20/hr IP`, `<=50 plots` | `{ idempotency_key, label, plots_geojson, net_mass_kg, hs_code, commodity_content_ratio, harvest_days, supplementary_unit_value? }` | Starts background batch audit job (prevents HTTP timeout on 50-plot GEE runs); returns `{ batch_id, status: "PROCESSING" }` (or immediate result for `<=5` plots) |
| `GET /workspace/batch/{id}/status` | **Firebase JWT** | None | Progressive batch status (`completed_plots / total_plots`, live trace steps, and final Batch KPIs + plot verdicts when `READY`) |
| `POST /workspace/watchdog/sweep` | **Firebase JWT**, `20/hr IP` | `{ batch_id? }` | Ranked rainforest encroachment / post-2020 clearing alerts + `wa.me` share URL + Anonymized Forest Incident Card JSON |
| `POST /workspace/plot/{id}/inspect-photo` | **Firebase JWT**, `10/hr IP`, `<=5 MB` | `multipart/form-data` (`field/drone photo`) | RAM-only Gemini Vision rubber-row observation note attached to plot review (never auto-changes verdict) |
| `POST /workspace/batch/{id}/sign-off` | **Firebase JWT** | `{ officer_name, attest_physical_id: true, plot_resolutions[] }` | Validates zero unresolved RED/AMBER plots, atomically updates Firestore annual ledger, generates SHA-256 hash, unlocks export |
| `GET /workspace/batch/{id}/export/traces` | **Firebase JWT** | None | Downloadable validated **EU TRACES NT v3.0 `.geojson`** (`<=25 MB`, 6 decimals) |
| `GET /workspace/batch/{id}/export/dossier` | **Firebase JWT** | None | Downloadable **Shipment-Bound Audit Dossier** (JSON/printable summary w/ SHA-256 hash & citations) |
| `GET /workspace/ledger` & `POST /workspace/reset` | **Firebase JWT** | None | Cumulative annual plot ledger + clean reset of **demo / unsigned `DRAFT` batches ONLY** (signed `APPROVED` batches preserved!) |
| `GET /system/benchmark` | Open (Read-Only) | None | Latest 50-plot benchmark scorecard & Phase 2/3 roadmap metadata |

---

## 8. UI / UX Design Standards, Plain-Language Copy & Route B Rules

*(Full Senior Product Designer UI specification, concrete hex tokens, WCAG contrast ratios, connected user journeys, and 14-point QA Gate live in `.agents/skills/ui-standards/SKILL.md` inside the repo.)*

### 8.1 Core Visual & UX Rules
1. **Light Mode Only & Daylight Readability:** Designed strictly in restrained daylight-readable light mode (no dark-neon cyberpunk themes, no glassmorphism, no emoji icons in UI, Lucide SVG icons only).
2. **Enforced Design Tokens:** Concrete hex tokens & type scale locked in `tokens.css` / Tailwind v4 `@theme` (`--color-*: initial`) so agents never drift into generic colors.
3. **Dual-Persona PWA + Enterprise Ergonomics:**
   - **Tab 1 (`/check`, Native Mobile-App PWA Feel `390x844`):** `display: "standalone"`, `100dvh`, `env(safe-area-inset-*)`, 48 px minimum tap targets, sticky bottom CTA, bottom sheets instead of cramped modals, rear-camera `capture="environment"`, subtle install trigger on Android + quiet manual install hint on iOS Safari, zero sideways scroll.
   - **Tab 2 (`/watch`, Desktop-First `1440x900` + Responsive Mobile):** Slim left sidebar (`Forest map`, `Volume checks`, `Export for EU (TRACES)`), top `Atlas` Map Command Bar, full-width satellite map hero, searchable/filterable table, docked right Inspector Rail.
4. **Design Reference Storage:** Approved Route B screenshots (`390x844`, `1440x900`) are saved in `docs/design-reference/` alongside `docs/design-deviations.md` (pending/approved deviations & known gaps).
5. **Brand Assets & Social Metadata:** Restrained geometric SVG logo + wordmark from `brand.ts`, `favicon.ico`, `icon.svg`, `apple-touch-icon.png` (180x180), PWA `192x192` & `512x512` maskable PNGs, `1200x630` `og-image.png`.

### 8.2 Unified Approved Plain-Language Copy Dictionary (Single Source of Truth)
**Three Mandatory Copy Rules:**
1. **Zero Internal Jargon on Primary UI:** Technical terms (`A-R-P`, `HDX`, `WDPA`, `ADK`, `SHA-256`, `BOM`, `RRISL`, `GeoJSON`) live behind expandable `Details` drawers or info icons. Tab 1 uses **zero acronyms**.
2. **Zero Long Dashes (`U+2014` em-dash or `U+2013` en-dash) & Zero Emoji in UI Copy:** Use commas, periods, or colons for punctuation, and crisp Lucide SVG icons for every visual indicator.
3. **Sinhala & Tamil Translations:** Derived directly from the plain-English strings below into `messages/{en,si,ta}.json` and proofread by a native speaker.

| Screen / Element | Exact Approved UI Label |
|---|---|
| **Welcome (`/`) Tagline** | `Keep Sri Lanka's rainforests standing, starting with forest-free rubber.` |
| **Top Nav Tabs** | `Forest-Safe Plot Check` · `Supply & Forest Watch` · `How it works & accuracy` |
| **Tab 1 Map Buttons** | `Capture My Location` · `Draw land corners` · `Upload map file` |
| **Tab 1 Document Options** | `Deed and permit` · `Permit only` · `Family land, no deed in my name` |
| **Tab 1 Atlas Filled Badge** | `Filled by Atlas. Please check.` |
| **Tab 1 Offline Buttons** | `Save for later (works without internet)` · `Upload and check saved plots` · `Delete saved plots from this phone` |
| **Tab 1 Verdicts** | `Forest-free. Ready to keep selling.` · `Needs a quick review: replanting` · `Not ready yet: [N] things to fix` |
| **Tab 1 Outputs** | `Download land report` · `What to fix: download or share on WhatsApp` · `Pre-check only. Your buyer completes the EU export check.` |
| **Tab 2 Sidebar Views** | `Forest map` (default) · `Volume checks` · `Export for EU (TRACES)` |
| **Tab 2 Watchdog & Atlas** | `Scan for forest clearing` · `Ask Atlas` · `See how Atlas checked this` |
| **Tab 2 Plot Inspection** | `Compare 2020 vs today` · `Confirm: this is replanting` · `Remove from this shipment` |
| **Tab 2 Export & Ledger** | `Rubber already supplied per plot this year` · `Clear draft & demo records` · `Review and sign off` · `Download audit record (tamper-proof)` |

---

## 9. 50-Plot Sri Lankan Ground-Truth Evaluation Benchmark (`F-20`)

Automated `pytest` suite covering **50 real traced Sri Lankan geographic locations** paired with anonymized permit patterns and PII-free photographed wrinkled synthetic deeds:
- **20 Clean Rubber Plots** (Kalutara, Kegalle, Ratnapura, Monaragala; points `<=4 ha` and polygons `>4 ha`, plus valid post-2020 `NP` on non-forest).
- **8 Protected-Forest Encroachments** (overlapping Sinharaja, Peak Wilderness, Kanneliya WDPA polygons -> 100% deterministic **RED**).
- **6 Legitimate `RP` Replanting Plots** (post-2020 canopy change outside WDPA with valid `RP` permit & non-forest 2020 baseline -> **AMBER** rescue).
- **4 Unverified Post-2020 Clearing / Forest-Conversion Cases** (post-2020 loss with NO permit, `RP` on 2020 natural forest, post-2020 `NP` on 2020 forest -> 100% **RED**).
- **6 Anti-Laundering & Ledger Traps** (3x excess kg, cumulative multi-shipment plot reuse, HS `4011` missing `NAR`, HS `4001` 60% latex DRC).
- **6 Geometry, Coordinate & Privacy Traps** (`>4 ha` point, blank-point `4 ha` trap, swapped lat/lon ocean coords, `<0.1 ha` plot, 9/12-digit NIC leakage test, cross-tenant isolation test).

**Published Metrics:** Precision, Recall, `0%` Deterministic Math Error Rate, `0%` NIC PII Leakage, `100%` Cross-Tenant Isolation, and Live GEE Latency.

---

## 10. Tight 3.5-Day Build Plan, Merge-By Cut Line & Ownership (7 Dec to 10 Dec, 23:59)

**Repo Hygiene & GitHub Issue Workflow:** Initialize inside dedicated subfolder `canopied/`, keep GitHub repo **private** until Dec 10 pre-submission `gitleaks` audit, zero AI attribution in git commits/PRs, zero forbidden event names inside repo files. Seed all 12 vertical-slice GitHub Issues (`F-01` to `F-23` with §4.4 acceptance criteria) via `gh` CLI before application coding. Every branch follows `feat/<issue-num>-<slug>` off `develop`, Conventional Commits referencing `(#<issue-num>)`, PR body with `Closes #<issue-num>`, merged into `develop` once CI + blind review are green (`main` stays strictly human-merged).

### Mandatory First-3-Hours Vertical Slice Gate (Day 1 Morning/Afternoon)
Before building secondary screens, auth, or batch features, Day 1 MUST prove the live core end-to-end within **3 hours**:
1. **Hour 0.0 to 0.5 (Live Dependency Smoke Test):** Run `models.list()` against billed Gemini API key to confirm active Vision/Explainer/Atlas model IDs, confirm live GEE (`JRC/GFC2020/V4` + 6-month cloud-masked Sentinel-2 composite), confirm Firestore read/write, and confirm local `STRtree` loading of HDX ADM4 + WDPA Sri Lanka from git-ignored `backend/data/`.
2. **Hour 0.5 to 2.5 (Core Loop Live on `/check`):** Drop pin/polygon on Esri Leaflet map + attach mock deed photo -> click `Check my land` -> live RAM-only Gemini Vision + NIC redaction + `A-R-P` math + HDX GN + WDPA Sinharaja buffer + live GEE 2020-vs-2026 composites + Deterministic 8-Case Verdict + Gemini explanation.
3. **Hour 2.5 to 3.0 (3-Plot Proof-of-Life Check):** Verify live in browser: (a) Kalutara clean rubber -> Green, (b) Sinharaja overlap -> Red block, (c) Post-2020 loss outside reserve with `RP` permit -> Amber replanting review.

### Day-by-Day Plan & Slice Merge-By Cut Line

| Window | Target Slices & Merge-By Deadline | Cut Rule ("If Not Merged by T, Skip Y") | Human Checkpoints |
|---|---|---|---|
| **Day 1 (Mon 7 Dec)** | **#1 Foundation + Guards + Firestore Schema + CI** & **#2 Hour-0 Smoke Test** & **#3 Deterministic GIS/Verdict/RRISL Engine** & **#4 GEE Cloud-Masked Provider** & **#6 First-3-Hours `/check` Vertical Slice**<br>*Merge-by: Mon 7 Dec, 23:00* | If GEE thumbnails stall past 18:00, ship JRC 2020 + Hansen stats first with cached composite URLs and unblock Vertical Slice; fix live thumbnail rendering on Day 2 morning. | **Today (Done/Assign):** Gemini credits screenshot captured; assign owners for 50-plot tracing & SI/TA proofreading; drop GIS zips into git-ignored `backend/data/`. Deploy initial Day-1 preview URL if ahead. |
| **Day 2 (Tue 8 Dec)** | **#5 ADK Pipeline + FTS5 Cited KB (`EUDR User Guide v3.0`)** & **#7 Route B Design System (`tokens.css`), `/`, PWA Manifest/SW, i18n (`EN`/`SI`/`TA`)** & **#8 Tab 1 Offline `IndexedDB` Queue & Fix Cards**<br>*Merge-by: Tue 8 Dec, 23:00* | If Tap-to-Speak audio input inside `Atlas` is not merged by Tue 21:00, **cut audio mic** and ship typed `Atlas` + Snap Deed + Singlish/Tanglish text cleanly. | **Evening (15 min):** Approve Tab 1 (`390x844`) & Tab 2 (`1440x900`) screenshots (save to `docs/design-reference/`); native proofreader checks `messages/{si,ta}.json`. |
| **Day 3 (Wed 9 Dec)** | **#9 Firebase Auth + Firestore Security Rules + Cross-Tenant Tests** & **#10 Tab 2 Forest Map, Watchdog Sweep, Volume Ledger, Sign-Off & TRACES Export** & **#11 Embedded `Atlas` (8 Tools)** & **#12 50-Plot Benchmark + Live Staging Deploy**<br>*Merge-by: Wed 9 Dec, 23:00* | If Walk-Boundary live GPS polyline tracking or binary PDF Dossier is not merged by Wed 15:00, **drop both** (keep 1-tap GPS + draw + KML/GeoJSON, and printable HTML + JSON Dossier). If `Atlas` Tab-2 Map Command Bar slips past Wed 20:00, keep Tab-1 intake + Tab-2 Cited Q&A Inspector Rail. | **Evening (20 min):** Test live Firebase App Hosting + Cloud Run URL on phone (PWA install) + laptop; verify pre-seeded test account & new signup; run Watchdog Sweep & TRACES export; run Lighthouse throttled mobile pass. |
| **Day 4 (Thu 10 Dec)** | **FEATURE FREEZE AT 12:00 PM!** Bug fixes, copy polish, and pre-submission human checklist ONLY. Zero new features after noon. | Zero scope changes after 12:00 PM. | **Afternoon/Evening:** Run full Pre-Submission Human Checklist (§12.3), flip repo public after `gitleaks`, capture IDE proof screenshots, record <=3-min demo video, submit before **23:59**. |

---

## 11. Numbered Product Decisions Log & Deferred Phase 2/3 Scope

*(Inside the repo, confirmed runtime changes append to `docs/product-decisions.md`, which overrides this FRD until synced.)*

| # | Decision | Rationale |
|---|---|---|
| **D-01** | Forest-First hierarchy (`Forest map` default Tab 2 hero; `Export for EU (TRACES)` automatic final receipt) | Aligns center of gravity with Sustainability impact while mirroring top B2B platforms. |
| **D-02** | Lead with 3 directly measured metrics (no fuzzy `tCO2e` headline) | Eliminates rough-multiplier criticism while showcasing exact GEE/WDPA/deterministic outputs. |
| **D-03** | Configurable `Canopied` & `Atlas` branding via env/config | Allows instant rebranding with zero hardcoded strings. |
| **D-04** | Embedded Action Agent `Atlas` (8 allowed tools, 3 hard-blocked safety boundaries, zero floating chatbot) | Unmistakable agentic UX with zero compliance risk. |
| **D-05** | Firebase Auth on `/watch` + zero login on `/check`; Cloud Firestore for persistent tenant state + read-only SQLite FTS5 for KB | Fixes Cloud Run ephemeral disk & multi-instance split-brain; adds 6th Google product + Firestore Security Rules isolation. |
| **D-06** | 100% Deterministic 8-Case Verdict Table in Rule-Pack (Python decides; Gemini only explains & adds photo notes, never softens) | Guarantees 100% reproducible triage accuracy and strict Responsible AI compliance. |
| **D-07** | Billed GCP project for Gemini API + Sri Lanka PDPA (2022) Privacy Notice + git-ignored `backend/data/` (WDPA licence safety) | Ensures honest zero-training privacy guarantee and prevents illegal WDPA redistribution in public repo. |
| **D-08** | Installable Mobile PWA (`manifest.ts`, standalone display, Service Worker) + `IndexedDB` `<canvas>` queue + 24-hr TTL + 1-tap delete | Delivers native mobile-app ergonomics for rural phones without app-store friction or shared-phone privacy leaks. |
| **D-09** | Single `GEESatelliteProvider` (6-month cloud-masked Sentinel-2 composites) + Firestore cache behind pluggable `SatelliteProvider` adapter | Keeps 4-day scope lean, avoids monsoon cloud blanks, and allows 1-line `GFWCopernicusProvider` commercial swap in Phase 2. |
| **D-10** | Hosting locked to **Firebase App Hosting + Google Cloud Run (`asia-south1`)**; Autonomous Night-Shift merges green reviewed `feat/*` PRs into `develop` (`main` human-only) | Unified Google Cloud story with Billing Budget Alerts + fast relay velocity. |

**Explicitly Deferred to Phase 2 (2027) & Phase 3 (2028+):** Hardened Supplier Invite Links *(optional stretch goal ONLY if ahead of schedule: 128-bit revocable token, 7-day expiry, quarantined Pending Inbox cap 25, 5/hr IP & 15/day token rate limits, explicit first-person farmer consent checkbox)*, Multi-role RBAC & Organization/Super Admin panels, PostgreSQL/PostGIS 5-year Article 12 Cloud Vault, Commercial GFW/Copernicus -> Commercial GEE switch, automated weekly WhatsApp Business API cron, Sri Lanka Timber/Furniture + UK FRC 2027 Rule-Packs, Official RDD QR Scanner, direct EU TRACES NT API push, on-demand 3m commercial imagery & CAASL local drone dispatch, ERP/weighbridge connectors, Conservation NGO Watchdog / Green-Bank TNFD / Verra dMRV / Authorized Government API Bridge.

---

## 12. Deployment, Ownership & Pre-Submission Human Checklist

### 12.1 Hosting, Region & Cost Controls (Locked All-Google Stack)
| Component | Host & Region | Cost & Spend Guardrail |
|---|---|---|
| **Web Frontend (Next.js PWA)** | **Firebase App Hosting** (`develop` auto-preview + `main` prod) | Free tier on Blaze; Billing Budget Alert (\$5/\$10) |
| **Backend API + ADK + GEE** | **Google Cloud Run (`asia-south1` Mumbai)** | Free tier (2M req/mo); `--max-instances=2`; `--min-instances=0` during Day 1-2 dev, `--min-instances=1` during Day 3-4 judging window |
| **Auth, DB, AI & Satellites** | **Firebase Auth** (50k MAU) + **Cloud Firestore** (free tier) + **Gemini API (Billed GCP Project)** + **GEE Community** (150 EECU-hrs) | Separate dev vs. demo Gemini keys; `DAILY_GEMINI_CAP=200` in Firestore; GCP Billing Budget Alerts |

### 12.2 Human Ownership Assignments (Confirm Today Before Shift 1)
1. **50-Plot Benchmark Dataset Owner:** Assign 1 teammate today to trace the 50 Sri Lankan geographic plots (including 8 touching Sinharaja) and photograph 3 wrinkled PII-free synthetic deeds.
2. **Sinhala & Tamil Native Proofreader:** Assign 1 teammate to review `frontend/messages/{si,ta}.json` on Day 2 evening.
3. **Pre-Seeded Reviewer Test Account:** Create 1 clean Email/Password account in Firebase Auth for reviewers (never committed in code; listed only in submission template & README).

### 12.3 Pre-Submission Human Checklist (Human-Only Gate on Thu 10 Dec)
- [ ] **Firebase Authorized Domains** include the live Firebase App Hosting URL (so sign-in works for reviewers).
- [ ] **API Key Restrictions:** Gemini API key restricted to Generative Language API (server-side Secret Manager only); Firebase Web API key restricted to authorized HTTP referrers.
- [ ] **Billing & Guardrails:** GCP Billing Budget Alert active (\$5/\$10); `DAILY_GEMINI_CAP` verified; Cloud Run flipped to `--min-instances=1`, `--max-instances=2` for judging window.
- [ ] **GEE Noncommercial Compliance:** Confirm `modified-voyage-424305-b9` remains Noncommercial Community tier and `backend/data/` (WDPA) is NOT present anywhere in git history.
- [ ] **Security & Wording Audit:** Run `gitleaks detect --source .` across full git history, verify zero forbidden event names & zero AI attribution in commits/docs, run `pnpm audit` + `pip-audit`, then flip GitHub repo **Public**.
- [ ] **Submission Artifacts:** Include live URL, public repo URL, pre-seeded test login (only in submission form & README), Gemini credits claim proof screenshots, development proof screenshots, and <=3-minute demo video before **23:59**.
