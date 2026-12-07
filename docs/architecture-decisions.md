# Architecture Decision Records (ADRs)

Numbered technical decisions logged with date and rationale during development.

## ADR-001 (2026-12-07): Cloud Firestore for Multi-Tenant State + Read-Only SQLite FTS5 for KB
- **Decision:** Store all persistent multi-tenant compliance state (`workspaces`, `batches`, `plots`, `annual_ledger`, `satellite_cache`, distributed rate-limit counters) in Cloud Firestore; use read-only container-baked SQLite (`backend/app/data/kb_fts.db`) strictly for `eudr_kb_fts`.
- **Rationale:** Cloud Run filesystem is ephemeral and scales to `--max-instances=2`. Writable SQLite would lose audit/ledger records on restart or split-brain across instances.

## ADR-002 (2026-12-07): Pluggable `SatelliteProvider` Adapter with 6-Month Cloud-Masked Sentinel-2 Composites
- **Decision:** Abstract satellite lookups behind `SatelliteProvider` (`GEESatelliteProvider` in Phase 1 with Firestore cache; `GFWCopernicusProvider` pluggable in Phase 2). Generate 6-month cloud-masked (`SCL`/`QA60`) median Sentinel-2 composites for 2020 and 2026.
- **Rationale:** Sri Lanka's wet-zone rubber belt experiences frequent monsoon cloud cover; single-date imagery blanks out frequently.

## ADR-003 (2026-12-07): Startup-Indexed `shapely.STRtree` Over Git-Ignored Local GIS Data
- **Decision:** Exclude `backend/data/` from git (respecting WDPA non-redistribution terms) and load HDX ADM4 (~14,043 GN polygons) and WDPA Sri Lanka (~685 reserves) once at FastAPI startup into `shapely.STRtree`.
- **Rationale:** Sub-5 ms spatial queries with zero third-party API latency and strict licence compliance.

## ADR-004 (2026-12-07): ADK Graph `Workflow`, Fail-Closed Satellite Guard & RAM-Only Multipart Uploads
- **Decision:** Orchestrate the 3-level pipeline via Google ADK 2.16.0 `Workflow` + `Runner`; enforce fail-closed `SATELLITE_UNVERIFIED_REVIEW` (`AMBER`) whenever satellite/GIS degrades and a verdict would otherwise be `GREEN` (preserving `RED` blocks); parse all image/PDF uploads (`<=5 MB`) via `_RamOnlyMultiPartParser` (`_RamBytesIO`) instead of Starlette's 1 MB `SpooledTemporaryFile`.
- **Rationale:** Eliminates deprecated ADK APIs, prevents false-`GREEN` approvals during GEE timeouts, and guarantees zero temp-disk photo spills across the full 5 MB upload cap (reuse `_RamOnlyMultiPartParser` on Issue `#10` `/inspect-photo`).
