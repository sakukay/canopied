export type LanguageCode = "en" | "si" | "ta";
export type VerdictType = "GREEN" | "AMBER" | "RED";
export type LegalityTier = 1 | 2 | 3;

export interface HealthResponse {
  status: string;
  app_name: string;
  assistant_name: string;
  active_rule_pack: string;
  satellite_provider: string;
  gemini_model: string;
  firestore_ok: boolean;
  gis_loaded: boolean;
}

export interface PointGeometry {
  type: "Point";
  coordinates: [number, number];
}

export interface PolygonGeometry {
  type: "Polygon";
  coordinates: number[][][];
}

export interface MultiPolygonGeometry {
  type: "MultiPolygon";
  coordinates: number[][][][];
}

export type GeoJsonGeometry = PointGeometry | PolygonGeometry | MultiPolygonGeometry;

export interface ExtractedField {
  value: string | number | null;
  confidence: number;
  needs_review: boolean;
}

export interface GnCentroid {
  gn_division: string;
  ds_division: string;
  district: string;
  province: string;
  adm4_pcode: string;
  center_lat: number;
  center_lon: number;
}

export type CrossCheckStatus = "matched" | "discrepancy" | "fallback_used";

export interface DocumentIntakeResult {
  fields: Record<string, ExtractedField>;
  low_confidence_fields: string[];
  legality_tier: LegalityTier;
  detected_language: string;
  badge_text: string;
  deed_arp_formatted: string | null;
  deed_area_ha: number | null;
  gn_centroid: GnCentroid | null;
  degraded: boolean;
  degraded_reason: string | null;
  model_used: string | null;
  latency_ms: number;
  cross_check_status?: CrossCheckStatus | null;
  cross_check_mismatches?: string[];
  cross_check_note?: string | null;
}

export interface PlotAuditRequest {
  geometry: GeoJsonGeometry;
  declared_area_ha?: number | null;
  auto_repair_geometry?: boolean;
  deed_arp?: string | null;
  acres?: number | null;
  roods?: number | null;
  perches?: number | null;
  deed_district?: string | null;
  deed_gn?: string | null;
  owner_name?: string | null;
  permit_code?: string | null;
  permit_owner_name?: string | null;
  rdd_reference_id?: string | null;
  legality_tier: LegalityTier;
  language: LanguageCode;
  include_ai_explanation?: boolean;
  bypass_satellite_cache?: boolean;
}

export interface ExplainedVerdict {
  verdict: VerdictType;
  rule_id: string;
  ui_label: string;
  reasons: string[];
  rule_pack_id: string;
  explanation_text: string;
  photo_observation_note: string | null;
}

export interface GeometryIssue {
  code: string;
  severity: "ERROR" | "WARNING";
  message: string;
}

export interface GeometryValidationResult {
  valid: boolean;
  geometry_type: string | null;
  normalized_geometry: GeoJsonGeometry | null;
  geometry_hash: string | null;
  area_ha: number | null;
  declared_area_ha: number | null;
  effective_area_ha: number | null;
  centroid_lon: number | null;
  centroid_lat: number | null;
  is_swapped_coords: boolean;
  is_blank_point_trap: boolean;
  was_self_intersecting: boolean;
  auto_repaired: boolean;
  requires_polygon: boolean;
  errors: GeometryIssue[];
  warnings: GeometryIssue[];
}

export interface AreaComparisonResult {
  deed_ha: number;
  gps_ha: number;
  diff_ha: number;
  diff_pct: number;
  status: VerdictType;
  message: string;
}

export interface DecodedPermit {
  raw_code: string;
  valid: boolean;
  year: number | null;
  cycle: number | null;
  permit_type: "NP" | "RP" | null;
  range_code: string | null;
  land_class: "S" | "E" | null;
  land_class_label: "Smallholder" | "Estate" | null;
  district_code: string | null;
  district_name: string | null;
  serial: string | null;
  rdd_reference_id: string | null;
  is_post_cutoff: boolean | null;
  verification_notice: string;
  error: string | null;
}

export type CheckStatus = "MATCH" | "WARN" | "MISMATCH" | "NOT_PROVIDED";

export interface FourWayConsistencyResult {
  owner_vs_permit_name: CheckStatus;
  deed_vs_gps_area: CheckStatus;
  deed_vs_hdx_location: CheckStatus;
  permit_vs_hdx_district: CheckStatus;
  area_comparison: AreaComparisonResult | null;
  overall_status: VerdictType;
  notes: string[];
  verification_notice: string;
}

export interface HDXLookupResult {
  in_sri_lanka: boolean;
  is_swapped_coords: boolean;
  province: string | null;
  district: string | null;
  ds_division: string | null;
  gn_division: string | null;
  gn_name_si: string | null;
  gn_name_ta: string | null;
  adm4_pcode: string | null;
  center_lat: number | null;
  center_lon: number | null;
  error_code: string | null;
  message: string;
  latency_ms: number;
}

export interface WDPAReserveMatch {
  site_id: string | null;
  name: string;
  designation: string | null;
  iucn_category: string | null;
}

export interface WDPACheckResult {
  wdpa_overlap: boolean;
  deterministic_verdict: "RED" | null;
  overlapping_reserves: WDPAReserveMatch[];
  nearest_reserve_name: string | null;
  nearest_reserve_designation: string | null;
  nearest_reserve_km: number | null;
  within_buffer_3km: boolean;
  message: string;
  latency_ms: number;
}

export interface SatelliteCheckResult {
  provider: string;
  geometry_hash: string;
  status: "ok" | "degraded_timeout" | "degraded_cloud" | "degraded_error";
  cache_hit: boolean;
  latency_ms: number;
  jrc_2020_forest: boolean | null;
  jrc_2020_forest_fraction: number | null;
  post_2020_loss_ha: number | null;
  loss_year: number | null;
  hansen_loss_ha: number | null;
  radd_alert_count: number;
  radd_alert_ha: number;
  radd_latest_year: number | null;
  radd_coverage_available: boolean;
  thumb_2020_url: string | null;
  thumb_2026_url: string | null;
  window_2020: string;
  window_2026: string;
  cloud_pct_2020: number | null;
  cloud_pct_2026: number | null;
  cloud_fallback: boolean;
  cloud_fallback_note: string | null;
  degraded: boolean;
  degraded_reason: string | null;
  datasets: string[];
  cached_at: string | null;
}

export interface RRISLCapacitySummary {
  area_ha: number;
  normal_annual_capacity_kg: number;
  ceiling_annual_capacity_kg: number;
  national_avg_min_kg_ha: number;
  national_avg_max_kg_ha: number;
}

export interface FixCard {
  language: LanguageCode;
  verdict: VerdictType;
  rule_id: string;
  headline: string;
  summary: string;
  steps: string[];
  whatsapp_text: string;
  watermark_notice: string;
}

export interface ChecklistItem {
  step_number: number;
  title: string;
  detail: string;
  responsible_office: string;
}

export interface RC123Checklist {
  form_code: "RC123";
  language: LanguageCode;
  title: string;
  subtitle: string;
  prefilled_fields: Record<string, string | number | null>;
  checklist_items: ChecklistItem[];
  printable_summary: string;
  whatsapp_text: string;
  disclaimer: string;
}

export interface KBCitation {
  doc_source: string;
  section_ref: string;
  snippet: string;
}

export interface TraceStep {
  step_id: string;
  level: 1 | 2 | 3;
  agent: string;
  tool: string;
  status: "ok" | "warning" | "blocked" | "degraded" | "skipped";
  title: string;
  summary: string;
  latency_ms: number;
  details: Record<string, unknown>;
}

export interface PlotAuditResult {
  verdict: ExplainedVerdict;
  geometry: GeometryValidationResult;
  arp: AreaComparisonResult | null;
  deed_area_ha: number | null;
  permit: DecodedPermit | null;
  consistency: FourWayConsistencyResult | null;
  hdx: HDXLookupResult | null;
  wdpa: WDPACheckResult | null;
  satellite: SatelliteCheckResult | null;
  rrisl_capacity: RRISLCapacitySummary | null;
  intake: DocumentIntakeResult | null;
  fix_card: FixCard;
  rc123_checklist: RC123Checklist | null;
  citations: KBCitation[];
  trace_steps: TraceStep[];
  watermarked_notice: string;
}

export interface ReserveFeatureProperties {
  site_id: string | null;
  name: string;
  designation: string | null;
  iucn_category: string | null;
}

export interface ReserveFeature {
  type: "Feature";
  properties: ReserveFeatureProperties;
  geometry: GeoJsonGeometry;
}

export interface ReserveFeatureCollection {
  type: "FeatureCollection";
  attribution: string;
  features: ReserveFeature[];
}

export class ApiError extends Error {
  status: number;
  detail: string;

  constructor(status: number, detail: string) {
    super(detail);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
  }
}

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
export const ALLOWED_DOCUMENT_MIMES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
]);

const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:8000/api/v1";

async function parseErrorDetail(response: Response, fallback: string): Promise<string> {
  try {
    const data = (await response.json()) as { detail?: unknown };
    if (typeof data.detail === "string" && data.detail.trim()) {
      return data.detail.trim();
    }
  } catch {
    // Ignore non-JSON error responses.
  }
  return fallback;
}

export async function fetchHealth(): Promise<HealthResponse> {
  const response = await fetch(`${API_BASE_URL}/health`, {
    method: "GET",
    headers: { Accept: "application/json" },
    cache: "no-store",
  });
  if (!response.ok) {
    const detail = await parseErrorDetail(
      response,
      `Health check failed with status ${response.status}`,
    );
    throw new ApiError(response.status, detail);
  }
  return (await response.json()) as HealthResponse;
}

export async function intakeDocument(
  file: File,
  options?: {
    language?: LanguageCode;
    legalityTierHint?: LegalityTier;
    signal?: AbortSignal;
  },
): Promise<DocumentIntakeResult> {
  if (file.size <= 0) {
    throw new ApiError(400, "Selected file is empty.");
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new ApiError(413, "File exceeds the 5 MB RAM-only upload limit.");
  }
  const normalizedMime = (file.type || "").split(";")[0].trim().toLowerCase();
  if (normalizedMime && !ALLOWED_DOCUMENT_MIMES.has(normalizedMime)) {
    throw new ApiError(
      415,
      "Unsupported file type. Please choose a JPEG, PNG, WebP, or PDF document.",
    );
  }

  const formData = new FormData();
  formData.append("file", file);
  formData.append("language", options?.language ?? "en");
  if (options?.legalityTierHint) {
    formData.append("legality_tier_hint", String(options.legalityTierHint));
  }

  const response = await fetch(`${API_BASE_URL}/plot/intake-document`, {
    method: "POST",
    body: formData,
    signal: options?.signal,
  });

  if (!response.ok) {
    const detail = await parseErrorDetail(
      response,
      `Document check failed (status ${response.status}).`,
    );
    throw new ApiError(response.status, detail);
  }

  return (await response.json()) as DocumentIntakeResult;
}

export function parseSseEventBlock(
  block: string,
): { event: string; data: string } | null {
  const normalized = block.replace(/\r\n/g, "\n").trim();
  if (!normalized) return null;

  let eventName = "message";
  const dataLines: string[] = [];
  for (const rawLine of normalized.split("\n")) {
    if (!rawLine || rawLine.startsWith(":")) continue;
    if (rawLine.startsWith("event:")) {
      eventName = rawLine.slice(6).trim() || "message";
    } else if (rawLine.startsWith("data:")) {
      dataLines.push(rawLine.slice(5).trimStart());
    }
  }
  if (dataLines.length === 0) return null;
  return { event: eventName, data: dataLines.join("\n") };
}

export interface GeometryValidationResponse {
  valid: boolean;
  geometry_type: string | null;
  normalized_geometry: GeoJsonGeometry | null;
  geometry_hash: string | null;
  area_ha: number | null;
  declared_area_ha: number | null;
  effective_area_ha: number | null;
  centroid_lon: number | null;
  centroid_lat: number | null;
  requires_polygon: boolean;
  errors: { code: string; severity: "ERROR" | "WARNING"; message: string }[];
  warnings: { code: string; severity: "ERROR" | "WARNING"; message: string }[];
}

export async function validatePlotGeometry(
  geometry: GeoJsonGeometry,
  declaredAreaHa?: number | null,
  signal?: AbortSignal,
): Promise<GeometryValidationResponse> {
  const response = await fetch(`${API_BASE_URL}/plot/validate-geometry`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      geometry,
      ...(declaredAreaHa && declaredAreaHa > 0
        ? { declared_area_ha: declaredAreaHa }
        : {}),
    }),
    signal,
  });
  if (!response.ok) {
    const detail = await parseErrorDetail(
      response,
      `Geometry validation failed (status ${response.status}).`,
    );
    throw new ApiError(response.status, detail);
  }
  return (await response.json()) as GeometryValidationResponse;
}

export async function auditPlot(
  payload: PlotAuditRequest,
  signal?: AbortSignal,
): Promise<PlotAuditResult> {
  const response = await fetch(`${API_BASE_URL}/plot/audit`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(payload),
    signal,
  });

  if (!response.ok) {
    const detail = await parseErrorDetail(
      response,
      `Plot audit failed (status ${response.status}).`,
    );
    throw new ApiError(response.status, detail);
  }

  return (await response.json()) as PlotAuditResult;
}

export async function auditPlotStream(
  payload: PlotAuditRequest,
  options?: {
    onTrace?: (step: TraceStep) => void;
    signal?: AbortSignal;
  },
): Promise<PlotAuditResult> {
  const signal = options?.signal;
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/plot/audit/stream`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      body: JSON.stringify(payload),
      signal,
    });
  } catch (err) {
    if (signal?.aborted) {
      throw err;
    }
    return auditPlot(payload, signal);
  }

  if (!response.ok) {
    if (response.status === 404 || response.status === 405 || response.status === 501) {
      return auditPlot(payload, signal);
    }
    const detail = await parseErrorDetail(
      response,
      `Plot audit failed (status ${response.status}).`,
    );
    throw new ApiError(response.status, detail);
  }

  const contentType = (response.headers.get("content-type") || "").toLowerCase();
  if (!response.body || (!contentType.includes("text/event-stream") && contentType.includes("application/json"))) {
    if (contentType.includes("application/json")) {
      return (await response.json()) as PlotAuditResult;
    }
    return auditPlot(payload, signal);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finalResult: PlotAuditResult | null = null;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (value) {
        buffer += decoder.decode(value, { stream: !done });
        const normalized = buffer.replace(/\r\n/g, "\n");
        const parts = normalized.split("\n\n");
        buffer = parts.pop() ?? "";
        for (const part of parts) {
          const parsed = parseSseEventBlock(part);
          if (!parsed) continue;
          if (parsed.event === "trace") {
            try {
              const step = JSON.parse(parsed.data) as TraceStep;
              options?.onTrace?.(step);
            } catch {
              // Ignore malformed partial trace frame.
            }
          } else if (parsed.event === "result") {
            finalResult = JSON.parse(parsed.data) as PlotAuditResult;
          }
        }
      }
      if (done) {
        if (buffer.trim()) {
          const parsed = parseSseEventBlock(buffer);
          if (parsed?.event === "result") {
            finalResult = JSON.parse(parsed.data) as PlotAuditResult;
          } else if (parsed?.event === "trace") {
            try {
              options?.onTrace?.(JSON.parse(parsed.data) as TraceStep);
            } catch {
              // Ignore malformed trailing trace frame.
            }
          }
        }
        break;
      }
    }
  } catch (err) {
    if (signal?.aborted) {
      throw err;
    }
    if (!finalResult) {
      return auditPlot(payload, signal);
    }
  }

  if (finalResult) {
    return finalResult;
  }
  return auditPlot(payload, signal);
}

export async function fetchNearbyReserves(
  lat: number,
  lon: number,
  radiusKm = 15,
  signal?: AbortSignal,
): Promise<ReserveFeatureCollection> {
  const params = new URLSearchParams({
    lat: lat.toFixed(6),
    lon: lon.toFixed(6),
    radius_km: String(Math.min(25, Math.max(1, radiusKm))),
  });

  const response = await fetch(`${API_BASE_URL}/plot/nearby-reserves?${params.toString()}`, {
    method: "GET",
    headers: { Accept: "application/json" },
    cache: "no-store",
    signal,
  });

  if (!response.ok) {
    const detail = await parseErrorDetail(
      response,
      `Nearby reserve lookup failed (status ${response.status}).`,
    );
    throw new ApiError(response.status, detail);
  }

  return (await response.json()) as ReserveFeatureCollection;
}

export interface GnSearchResponse {
  results: GnCentroid[];
}

export async function searchGnDivisions(
  query: string,
  district?: string | null,
  limit = 8,
  signal?: AbortSignal,
): Promise<GnCentroid[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) {
    return [];
  }
  const params = new URLSearchParams({
    q: trimmed,
    limit: String(Math.min(10, Math.max(1, limit))),
  });
  if (district && district.trim()) {
    params.set("district", district.trim());
  }

  const response = await fetch(`${API_BASE_URL}/plot/gn-search?${params.toString()}`, {
    method: "GET",
    headers: { Accept: "application/json" },
    cache: "no-store",
    signal,
  });

  if (!response.ok) {
    const detail = await parseErrorDetail(
      response,
      `Village search failed (status ${response.status}).`,
    );
    throw new ApiError(response.status, detail);
  }

  const data = (await response.json()) as GnSearchResponse;
  return Array.isArray(data.results) ? data.results : [];
}

export type WorkspaceOrgType = "exporter" | "auditor" | "ngo" | "government";

export interface WorkspaceProfile {
  tenant_uid: string;
  org_name: string;
  org_type: WorkspaceOrgType;
  role: string;
  active_rule_packs: string[];
  enabled_modules: string[];
  created_at: string;
}

export interface DailyGeminiQuota {
  used: number;
  cap: number;
  remaining: number;
}

export interface WorkspaceMeResponse {
  workspace: WorkspaceProfile;
  email: string | null;
  batch_count: number;
  quota: DailyGeminiQuota | null;
}

export interface WorkspaceProfileSummary {
  total_groups: number;
  active_groups: number;
  approved_groups: number;
  ledger_year: number;
  ledger_plot_count: number;
  ledger_total_approved_dry_kg: number;
}

export interface WorkspaceProfileResponse {
  workspace: WorkspaceProfile;
  email: string | null;
  summary: WorkspaceProfileSummary;
  quota: DailyGeminiQuota | null;
}

export interface WorkspaceResetResult {
  deleted_draft_batches: number;
  preserved_approved_batches: number;
}

export interface AnnualLedgerEntry {
  year: number;
  plot_key: string;
  total_approved_dry_kg: number;
  area_ha: number;
  batch_ids: string[];
  updated_at: string;
  cumulative_yield_kg_ha_yr?: number;
  zone?: VerdictType;
  status_label?: string;
}

export interface WorkspaceLedgerResponse {
  tenant_uid: string;
  year: number;
  entries: AnnualLedgerEntry[];
}

export interface BatchKpis {
  forest_free_verified_ha: number;
  forest_clearing_found_ha: number;
  inside_protected_forest_ha?: number;
  farmers_kept_selling: number;
  replanting_pending_review: number;
  nearest_flagged_reserve_km: number | null;
  nearest_flagged_reserve_name: string | null;
  unresolved_red_count: number;
  unresolved_amber_count: number;
  active_plot_count: number;
  total_active_area_ha: number;
}

export interface BatchIntegrityIssue {
  code: string;
  severity: "WARNING" | "ERROR";
  plot_refs: string[];
  message: string;
}

export interface PlotVolumeAllocation {
  plot_id: string;
  plot_ref: string;
  plot_key: string;
  area_ha: number;
  batch_allocated_dry_kg: number;
  prior_approved_dry_kg: number;
  cumulative_dry_kg: number;
  cumulative_yield_kg_ha_yr: number;
  zone: VerdictType;
}

export interface BatchVolumeCheck {
  hs_code: string;
  net_mass_kg: number;
  commodity_content_ratio: number;
  implied_dry_nr_kg: number;
  total_area_ha: number;
  harvest_days: number;
  annualized_yield_kg_ha_yr: number;
  prior_approved_dry_kg: number;
  cumulative_dry_nr_kg: number;
  cumulative_yield_kg_ha_yr: number;
  effective_yield_kg_ha_yr: number;
  normal_annual_capacity_kg: number;
  ceiling_annual_capacity_kg: number;
  zone: VerdictType;
  nar_check: {
    hs_code: string;
    hs_heading: string;
    nar_required: boolean;
    supplementary_unit_code: "NAR" | null;
    supplementary_unit_value: number | null;
    valid: boolean;
    message: string;
  };
  export_blocked: boolean;
  cumulative_reuse_blocked: boolean;
  flagged_plot_keys: string[];
  plot_allocations: PlotVolumeAllocation[];
  message: string;
}

export interface BackendBatchPlot {
  plot_id: string;
  plot_index: number;
  plot_ref: string;
  geometry_hash?: string | null;
  geometry?: GeoJsonGeometry;
  area_ha: number;
  arp_display?: string | null;
  district: string;
  ds_division: string;
  admin_unit: string;
  in_sri_lanka?: boolean;
  country_iso?: string;
  permit_code: string | null;
  permit_type: "NP" | "RP" | null;
  replanting_year: number | null;
  legality_tier?: LegalityTier;
  owner_name: string;
  wdpa_overlap: boolean;
  nearest_reserve_km: number | null;
  nearest_reserve_name: string | null;
  baseline_2020_forest: boolean;
  post_2020_loss_ha: number;
  loss_year: number | null;
  thumb_2020_url?: string | null;
  thumb_2026_url?: string | null;
  cloud_pct_2020?: number | null;
  cloud_pct_2026?: number | null;
  cloud_fallback?: boolean;
  cloud_fallback_note?: string | null;
  satellite_status?: string;
  verdict: VerdictType;
  verdict_rule_id: string;
  ui_label: string;
  explanation: string;
  officer_override: "CONFIRMED_REPLANTING" | "REMOVED" | null;
  officer_note?: string | null;
  photo_observation_note?: string | null;
  photo_canopy_assessment?: string | null;
  removed_from_shipment?: boolean;
  allocated_commodity_mass_kg?: number | null;
  trace_steps: { level: 1 | 2 | 3; title: string; summary: string; latency_ms: number; status?: string }[];
}

export interface BatchSummaryItem {
  batch_id: string;
  label: string;
  status: "DRAFT" | "PROCESSING" | "READY" | "APPROVED" | "FAILED";
  is_sample: boolean;
  hs_code?: string;
  net_mass_kg?: number;
  commodity_content_ratio?: number;
  harvest_days?: number;
  supplementary_unit_value?: number | null;
  completed_plots?: number;
  total_plots?: number;
  signed_by_name?: string | null;
  signed_at?: string | null;
  dossier_sha256?: string | null;
  created_at?: string;
  kpis?: BatchKpis | null;
}

export interface BatchAuditRequestPayload {
  idempotency_key: string;
  label: string;
  is_sample?: boolean;
  plots_geojson: {
    type: "FeatureCollection";
    features: {
      type: "Feature";
      properties: Record<string, unknown>;
      geometry: GeoJsonGeometry;
    }[];
  };
  hs_code: string;
  net_mass_kg: number;
  commodity_content_ratio: number;
  harvest_days: number;
  supplementary_unit_value?: number | null;
}

export interface BatchAuditAcceptedResponse {
  batch_id: string;
  status: "PROCESSING" | "READY" | "APPROVED" | "FAILED";
  completed_plots: number;
  total_plots: number;
  deduplicated: boolean;
}

export interface AppendBatchPlotsResponse {
  batch_id: string;
  status: "PROCESSING" | "READY" | "APPROVED" | "FAILED";
  added_plot_ids: string[];
  completed_plots: number;
  total_plots: number;
}

export interface BatchStatusResponse {
  batch_id: string;
  tenant_uid: string;
  status: "DRAFT" | "PROCESSING" | "READY" | "APPROVED" | "FAILED";
  label: string;
  is_sample: boolean;
  hs_code: string;
  net_mass_kg: number;
  commodity_content_ratio: number;
  harvest_days: number;
  supplementary_unit_code: "NAR" | null;
  supplementary_unit_value: number | null;
  completed_plots: number;
  total_plots: number;
  progress_pct: number;
  signed_by_name: string | null;
  signed_at: string | null;
  dossier_sha256: string | null;
  created_at?: string | null;
  completed_at?: string | null;
  error_message?: string | null;
  kpis: BatchKpis;
  integrity_issues: BatchIntegrityIssue[];
  volume_check: BatchVolumeCheck;
  plots: BackendBatchPlot[];
}

export interface BatchCustomsUpdatePayload {
  hs_code?: string;
  net_mass_kg?: number;
  commodity_content_ratio?: number;
  harvest_days?: number;
  supplementary_unit_value?: number | null;
}

export interface PlotResolutionResponse {
  plot: BackendBatchPlot;
  kpis: BatchKpis;
  integrity_issues: BatchIntegrityIssue[];
  volume_check: BatchVolumeCheck;
}

export interface RefreshPlotImageryResponse {
  plot_id: string;
  thumb_2020_url: string | null;
  thumb_2026_url: string | null;
  refreshed: boolean;
  persisted: boolean;
}

export interface WatchdogAlertItem {
  alert_id: string;
  batch_id: string;
  batch_label: string;
  plot_id: string;
  plot_ref: string;
  severity: "RED" | "AMBER";
  is_buffer_monitoring?: boolean;
  district: string;
  gn_division: string;
  wdpa_overlap: boolean;
  nearest_reserve_name: string;
  nearest_reserve_km: number | null;
  post_2020_loss_ha: number;
  loss_year: number | null;
  summary: string;
  wa_me_url: string;
  anonymized_incident_card: Record<string, unknown>;
}

export interface WatchdogSweepResponse {
  total_alerts: number;
  red_alerts: number;
  amber_alerts: number;
  alerts: WatchdogAlertItem[];
}

export interface PhotoInspectionResponse {
  plot_id: string;
  batch_id: string;
  verdict: VerdictType;
  officer_override: string | null;
  canopy_assessment: string;
  observation_note: string;
  degraded: boolean;
  model_used: string | null;
  latency_ms: number;
  auto_approved: boolean;
}

export interface BatchSignOffPayload {
  officer_name: string;
  attest_physical_id: boolean;
  attest_original_permit: boolean;
  attest_eudr_compliance: boolean;
  hs_code?: string;
  net_mass_kg?: number;
  commodity_content_ratio?: number;
  harvest_days?: number;
  supplementary_unit_value?: number | null;
  plot_resolutions?: {
    plot_id: string;
    resolution: "CONFIRMED_REPLANTING" | "REMOVED";
    note?: string;
  }[];
}

export async function bootstrapWorkspace(
  idToken: string,
  profile?: { org_name?: string; org_type?: WorkspaceOrgType },
  signal?: AbortSignal,
): Promise<WorkspaceMeResponse> {
  const response = await fetch(`${API_BASE_URL}/workspace/bootstrap`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${idToken}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(profile ?? {}),
    signal,
  });
  if (!response.ok) {
    const detail = await parseErrorDetail(
      response,
      `Workspace setup failed (status ${response.status}).`,
    );
    throw new ApiError(response.status, detail);
  }
  return (await response.json()) as WorkspaceMeResponse;
}

export async function fetchWorkspaceMe(
  idToken: string,
  signal?: AbortSignal,
): Promise<WorkspaceMeResponse> {
  const response = await fetch(`${API_BASE_URL}/workspace/me`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${idToken}`,
      Accept: "application/json",
    },
    cache: "no-store",
    signal,
  });
  if (!response.ok) {
    const detail = await parseErrorDetail(
      response,
      `Workspace load failed (status ${response.status}).`,
    );
    throw new ApiError(response.status, detail);
  }
  return (await response.json()) as WorkspaceMeResponse;
}

export async function fetchWorkspaceProfile(
  idToken: string,
  signal?: AbortSignal,
): Promise<WorkspaceProfileResponse> {
  const response = await fetch(`${API_BASE_URL}/workspace/profile`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${idToken}`,
      Accept: "application/json",
    },
    cache: "no-store",
    signal,
  });
  if (!response.ok) {
    const detail = await parseErrorDetail(
      response,
      `Profile load failed (status ${response.status}).`,
    );
    throw new ApiError(response.status, detail);
  }
  return (await response.json()) as WorkspaceProfileResponse;
}

export async function updateWorkspaceProfile(
  idToken: string,
  payload: { org_name?: string; org_type?: WorkspaceOrgType },
  signal?: AbortSignal,
): Promise<WorkspaceProfileResponse> {
  const response = await fetch(`${API_BASE_URL}/workspace/profile`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${idToken}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(payload),
    signal,
  });
  if (!response.ok) {
    const detail = await parseErrorDetail(
      response,
      `Profile update failed (status ${response.status}).`,
    );
    throw new ApiError(response.status, detail);
  }
  return (await response.json()) as WorkspaceProfileResponse;
}

export async function fetchWorkspaceLedger(
  idToken: string,
  year?: number,
  signal?: AbortSignal,
): Promise<WorkspaceLedgerResponse> {
  const query = year ? `?year=${encodeURIComponent(String(year))}` : "";
  const response = await fetch(`${API_BASE_URL}/workspace/ledger${query}`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${idToken}`,
      Accept: "application/json",
    },
    cache: "no-store",
    signal,
  });
  if (!response.ok) {
    const detail = await parseErrorDetail(
      response,
      `Annual ledger load failed (status ${response.status}).`,
    );
    throw new ApiError(response.status, detail);
  }
  return (await response.json()) as WorkspaceLedgerResponse;
}

export async function resetWorkspaceDrafts(
  idToken: string,
  signal?: AbortSignal,
): Promise<WorkspaceResetResult> {
  const response = await fetch(`${API_BASE_URL}/workspace/reset`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${idToken}`,
      Accept: "application/json",
    },
    signal,
  });
  if (!response.ok) {
    const detail = await parseErrorDetail(
      response,
      `Workspace reset failed (status ${response.status}).`,
    );
    throw new ApiError(response.status, detail);
  }
  return (await response.json()) as WorkspaceResetResult;
}

export async function listWorkspaceBatches(
  idToken: string,
  limit = 25,
  offset = 0,
  signal?: AbortSignal,
): Promise<BatchSummaryItem[]> {
  const params = new URLSearchParams({
    limit: String(limit),
    offset: String(offset),
  });
  const response = await fetch(`${API_BASE_URL}/workspace/batches?${params.toString()}`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${idToken}`,
      Accept: "application/json",
    },
    cache: "no-store",
    signal,
  });
  if (!response.ok) {
    const detail = await parseErrorDetail(
      response,
      `Failed to load workspace batches (status ${response.status}).`,
    );
    throw new ApiError(response.status, detail);
  }
  const data = (await response.json()) as { batches?: BatchSummaryItem[] };
  return Array.isArray(data.batches) ? data.batches : [];
}

export async function createWorkspaceBatch(
  idToken: string,
  payload: {
    label: string;
    hs_code?: string;
    net_mass_kg?: number;
    commodity_content_ratio?: number;
    harvest_days?: number;
    supplementary_unit_value?: number | null;
  },
  signal?: AbortSignal,
): Promise<BatchStatusResponse> {
  const response = await fetch(`${API_BASE_URL}/workspace/batches`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${idToken}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(payload),
    signal,
  });
  if (!response.ok) {
    const detail = await parseErrorDetail(
      response,
      `Failed to create group (status ${response.status}).`,
    );
    throw new ApiError(response.status, detail);
  }
  return (await response.json()) as BatchStatusResponse;
}

export async function renameWorkspaceBatch(
  idToken: string,
  batchId: string,
  label: string,
  signal?: AbortSignal,
): Promise<BatchStatusResponse> {
  const response = await fetch(
    `${API_BASE_URL}/workspace/batch/${encodeURIComponent(batchId)}`,
    {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${idToken}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ label }),
      signal,
    },
  );
  if (!response.ok) {
    const detail = await parseErrorDetail(
      response,
      `Failed to rename group (status ${response.status}).`,
    );
    throw new ApiError(response.status, detail);
  }
  return (await response.json()) as BatchStatusResponse;
}

export async function deleteWorkspaceBatch(
  idToken: string,
  batchId: string,
  signal?: AbortSignal,
): Promise<{ deleted: boolean; batch_id: string }> {
  const response = await fetch(
    `${API_BASE_URL}/workspace/batch/${encodeURIComponent(batchId)}`,
    {
      method: "DELETE",
      headers: {
        Authorization: `Bearer ${idToken}`,
        Accept: "application/json",
      },
      signal,
    },
  );
  if (!response.ok) {
    const detail = await parseErrorDetail(
      response,
      `Failed to delete group (status ${response.status}).`,
    );
    throw new ApiError(response.status, detail);
  }
  return (await response.json()) as { deleted: boolean; batch_id: string };
}

export async function duplicateWorkspaceBatch(
  idToken: string,
  batchId: string,
  label?: string,
  signal?: AbortSignal,
): Promise<BatchStatusResponse> {
  const response = await fetch(
    `${API_BASE_URL}/workspace/batch/${encodeURIComponent(batchId)}/duplicate`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${idToken}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(label ? { label } : {}),
      signal,
    },
  );
  if (!response.ok) {
    const detail = await parseErrorDetail(
      response,
      `Failed to duplicate group (status ${response.status}).`,
    );
    throw new ApiError(response.status, detail);
  }
  return (await response.json()) as BatchStatusResponse;
}

export async function appendPlotsToBatch(
  idToken: string,
  batchId: string,
  plotsGeojson: BatchAuditRequestPayload["plots_geojson"],
  signal?: AbortSignal,
): Promise<AppendBatchPlotsResponse> {
  const response = await fetch(
    `${API_BASE_URL}/workspace/batch/${encodeURIComponent(batchId)}/plots`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${idToken}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ plots_geojson: plotsGeojson }),
      signal,
    },
  );
  if (!response.ok) {
    const detail = await parseErrorDetail(
      response,
      `Failed to add plots to group (status ${response.status}).`,
    );
    throw new ApiError(response.status, detail);
  }
  return (await response.json()) as AppendBatchPlotsResponse;
}

export async function startBatchAudit(
  idToken: string,
  payload: BatchAuditRequestPayload,
  signal?: AbortSignal,
): Promise<BatchAuditAcceptedResponse> {
  const response = await fetch(`${API_BASE_URL}/workspace/batch/audit`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${idToken}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(payload),
    signal,
  });
  if (!response.ok) {
    const detail = await parseErrorDetail(
      response,
      `Batch audit start failed (status ${response.status}).`,
    );
    throw new ApiError(response.status, detail);
  }
  return (await response.json()) as BatchAuditAcceptedResponse;
}

export async function fetchBatchStatus(
  idToken: string,
  batchId: string,
  signal?: AbortSignal,
): Promise<BatchStatusResponse> {
  const response = await fetch(
    `${API_BASE_URL}/workspace/batch/${encodeURIComponent(batchId)}/status`,
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${idToken}`,
        Accept: "application/json",
      },
      cache: "no-store",
      signal,
    },
  );
  if (!response.ok) {
    const detail = await parseErrorDetail(
      response,
      `Batch status load failed (status ${response.status}).`,
    );
    throw new ApiError(response.status, detail);
  }
  return (await response.json()) as BatchStatusResponse;
}

export async function updateBatchCustoms(
  idToken: string,
  batchId: string,
  payload: BatchCustomsUpdatePayload,
  signal?: AbortSignal,
): Promise<BatchStatusResponse> {
  const response = await fetch(
    `${API_BASE_URL}/workspace/batch/${encodeURIComponent(batchId)}/customs`,
    {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${idToken}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(payload),
      signal,
    },
  );
  if (!response.ok) {
    const detail = await parseErrorDetail(
      response,
      `Failed to update customs details (status ${response.status}).`,
    );
    throw new ApiError(response.status, detail);
  }
  return (await response.json()) as BatchStatusResponse;
}

export async function resolveBatchPlot(
  idToken: string,
  batchId: string,
  plotId: string,
  resolution: "CONFIRMED_REPLANTING" | "REMOVED" | "RESET_REVIEW",
  note?: string,
  signal?: AbortSignal,
): Promise<PlotResolutionResponse> {
  const response = await fetch(
    `${API_BASE_URL}/workspace/batch/${encodeURIComponent(batchId)}/plots/${encodeURIComponent(plotId)}/resolution`,
    {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${idToken}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ resolution, note: note ?? null }),
      signal,
    },
  );
  if (!response.ok) {
    const detail = await parseErrorDetail(
      response,
      `Plot resolution update failed (status ${response.status}).`,
    );
    throw new ApiError(response.status, detail);
  }
  return (await response.json()) as PlotResolutionResponse;
}

export async function refreshPlotImagery(
  batchId: string,
  plotId: string,
  options?: { force?: boolean; signal?: AbortSignal },
  idToken?: string | null,
): Promise<RefreshPlotImageryResponse> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  if (idToken) {
    headers.Authorization = `Bearer ${idToken}`;
  }
  const response = await fetch(
    `${API_BASE_URL}/workspace/batch/${encodeURIComponent(batchId)}/plots/${encodeURIComponent(plotId)}/refresh-imagery`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({ force: Boolean(options?.force) }),
      signal: options?.signal,
    },
  );
  if (!response.ok) {
    const detail = await parseErrorDetail(
      response,
      `Satellite image refresh failed (status ${response.status}).`,
    );
    throw new ApiError(response.status, detail);
  }
  return (await response.json()) as RefreshPlotImageryResponse;
}

export async function fetchBatchReserves(
  idToken: string,
  batchId: string,
  signal?: AbortSignal,
): Promise<ReserveFeatureCollection> {
  const response = await fetch(
    `${API_BASE_URL}/workspace/batch/${encodeURIComponent(batchId)}/reserves`,
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${idToken}`,
        Accept: "application/json",
      },
      cache: "no-store",
      signal,
    },
  );
  if (!response.ok) {
    const detail = await parseErrorDetail(
      response,
      `Batch reserve lookup failed (status ${response.status}).`,
    );
    throw new ApiError(response.status, detail);
  }
  return (await response.json()) as ReserveFeatureCollection;
}

export async function runWatchdogSweep(
  idToken: string,
  batchId?: string | null,
  signal?: AbortSignal,
): Promise<WatchdogSweepResponse> {
  const response = await fetch(`${API_BASE_URL}/workspace/watchdog/sweep`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${idToken}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(batchId ? { batch_id: batchId } : {}),
    signal,
  });
  if (!response.ok) {
    const detail = await parseErrorDetail(
      response,
      `Watchdog sweep failed (status ${response.status}).`,
    );
    throw new ApiError(response.status, detail);
  }
  return (await response.json()) as WatchdogSweepResponse;
}

export async function inspectPlotFieldPhoto(
  idToken: string,
  batchId: string,
  plotId: string,
  file: File,
  language: LanguageCode = "en",
  signal?: AbortSignal,
): Promise<PhotoInspectionResponse> {
  if (file.size <= 0) {
    throw new ApiError(400, "Selected photo is empty.");
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new ApiError(413, "Photo exceeds the 5 MB RAM-only upload limit.");
  }
  const normalizedMime = (file.type || "").split(";")[0].trim().toLowerCase();
  if (normalizedMime && !new Set(["image/jpeg", "image/png", "image/webp"]).has(normalizedMime)) {
    throw new ApiError(415, "Unsupported photo format. Use JPEG, PNG, or WebP.");
  }

  const formData = new FormData();
  formData.append("batch_id", batchId);
  formData.append("language", language);
  formData.append("file", file);

  const response = await fetch(
    `${API_BASE_URL}/workspace/plot/${encodeURIComponent(plotId)}/inspect-photo`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
      body: formData,
      signal,
    },
  );
  if (!response.ok) {
    const detail = await parseErrorDetail(
      response,
      `Field photo inspection failed (status ${response.status}).`,
    );
    throw new ApiError(response.status, detail);
  }
  return (await response.json()) as PhotoInspectionResponse;
}

export async function signOffBatch(
  idToken: string,
  batchId: string,
  payload: BatchSignOffPayload,
  signal?: AbortSignal,
): Promise<BatchSummaryItem> {
  const response = await fetch(
    `${API_BASE_URL}/workspace/batch/${encodeURIComponent(batchId)}/sign-off`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${idToken}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(payload),
      signal,
    },
  );
  if (!response.ok) {
    const detail = await parseErrorDetail(
      response,
      `Batch sign-off failed (status ${response.status}).`,
    );
    throw new ApiError(response.status, detail);
  }
  return (await response.json()) as BatchSummaryItem;
}

export async function exportBatchTraces(
  idToken: string,
  batchId: string,
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  const response = await fetch(
    `${API_BASE_URL}/workspace/batch/${encodeURIComponent(batchId)}/export/traces`,
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${idToken}`,
        Accept: "application/json",
      },
      cache: "no-store",
      signal,
    },
  );
  if (!response.ok) {
    const detail = await parseErrorDetail(
      response,
      `TRACES GeoJSON export failed (status ${response.status}).`,
    );
    throw new ApiError(response.status, detail);
  }
  return (await response.json()) as Record<string, unknown>;
}

export async function exportBatchDossier(
  idToken: string,
  batchId: string,
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  const response = await fetch(
    `${API_BASE_URL}/workspace/batch/${encodeURIComponent(batchId)}/export/dossier`,
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${idToken}`,
        Accept: "application/json",
      },
      cache: "no-store",
      signal,
    },
  );
  if (!response.ok) {
    const detail = await parseErrorDetail(
      response,
      `Audit dossier export failed (status ${response.status}).`,
    );
    throw new ApiError(response.status, detail);
  }
  return (await response.json()) as Record<string, unknown>;
}

export type AtlasActiveTab = "check" | "watch";

export interface AtlasUiAction {
  action_id?: string | null;
  type:
    | "FILL_FORM"
    | "CENTER_MAP"
    | "FILTER_VIEW"
    | "RUN_AUDIT"
    | "RUN_WATCHDOG"
    | "SHOW_FIX_CARD"
    | "OPEN_PLOT"
    | "SWITCH_VIEW"
    | "PREFILL_VOLUME"
    | "OPEN_ADD_PLOT"
    | "OPEN_UPLOAD"
    | "OPEN_FOREST_SUMMARY"
    | "SWITCH_GROUP"
    | "LOAD_SAMPLE"
    | "PRINT_AUDIT_REPORT"
    | "GO_TO_STEP"
    | "CAPTURE_GPS"
    | "SAVE_FOR_LATER"
    | "OPEN_SAVED_DRAFTS"
    | "SYNC_DRAFTS"
    | "CLEAR_DRAFTS"
    | "LOAD_DRAFT"
    | "CLEAR_MAP"
    | "RESET_PAPERS"
    | "CHECK_ANOTHER_PLOT"
    | "PROPOSE_PIN"
    | "START_GPS_WALK"
    | "OPEN_DRAFT_PLOTS_REVIEW"
    | "FILL_ADD_PLOT_FORM"
    | "REFRESH_GROUP"
    | "GROUP_DELETED"
    | "WORKSPACE_RESET";
  payload: Record<string, unknown>;
}

export interface AtlasConfirmationCard {
  confirmation_id: string;
  action_type:
    | "create_group"
    | "rename_group"
    | "add_plot"
    | "remove_plot"
    | "delete_group"
    | "reset_workspace"
    | "import_plots_from_files";
  title: string;
  summary: string;
  details: string[];
  confirm_label: string;
  cancel_label: string;
  destructive: boolean;
  status: "pending" | "confirmed" | "cancelled";
  batch_id?: string | null;
  payload: Record<string, unknown>;
}

export interface AtlasConfirmationAction {
  confirmation_id: string;
  decision: "yes" | "no";
  card?: AtlasConfirmationCard | Record<string, unknown> | null;
}

export interface AtlasImportPreview {
  target: "current" | "new";
  group_name: string;
  valid_count: number;
  rejected_count: number;
  rejected_rows: { file: string; row: number; plot_ref?: string | null; reason: string }[];
  file_summaries: { file: string; valid_count: number; rejected_count: number }[];
  sample_plots: {
    plot_ref: string;
    owner_name: string;
    area_ha: number;
    geometry_type?: string | null;
    lat?: number | null;
    lon?: number | null;
  }[];
  bounds?: {
    min_lat: number;
    max_lat: number;
    min_lon: number;
    max_lon: number;
  } | null;
  truncated_to_max?: boolean;
}

export interface AtlasImportSummary {
  batch_id: string;
  group_name: string;
  imported_count: number;
  rejected_count: number;
  green_count: number;
  amber_count: number;
  red_count: number;
  plots: AtlasMatchedPlotSummary[];
}

export interface AtlasDraftPlotRow {
  plot_ref: string;
  owner_name: string;
  lat: number;
  lon: number;
  area_ha: number;
  district?: string | null;
  gn_division?: string | null;
  permit_code?: string | null;
  legality_tier?: LegalityTier;
  confidence?: number;
}

export interface AtlasDraftPlotsReview {
  saved: boolean;
  source_note: string;
  plot_count: number;
  plots: AtlasDraftPlotRow[];
}

export interface AtlasProposedPin {
  lat: number;
  lon: number;
  source: string;
  source_file?: string | null;
  label: string;
  confirmed: boolean;
}

export interface AtlasPendingClientAction {
  action_id: string;
  type: string;
  payload: Record<string, unknown>;
}

export interface AtlasClientActionResult {
  action_id: string;
  type: string;
  ok: boolean;
  data?: Record<string, unknown>;
  error?: string | null;
}

export interface AtlasMatchedPlotSummary {
  plot_id: string;
  plot_ref: string;
  district?: string;
  ds_division?: string;
  admin_unit?: string;
  area_ha?: number;
  arp_display?: string;
  permit_code?: string | null;
  permit_type?: "NP" | "RP" | null;
  legality_tier?: LegalityTier;
  owner_name?: string;
  wdpa_overlap?: boolean;
  nearest_reserve_km?: number | null;
  nearest_reserve_name?: string | null;
  baseline_2020_forest?: boolean;
  post_2020_loss_ha?: number;
  loss_year?: number | null;
  verdict: VerdictType;
  verdict_rule_id?: string;
  ui_label?: string;
  explanation?: string;
  officer_override?: "CONFIRMED_REPLANTING" | "REMOVED" | null;
  removed_from_shipment?: boolean;
  trace_steps?: {
    level: 1 | 2 | 3;
    title: string;
    summary: string;
    latency_ms: number;
    status?: string;
  }[];
}

export interface AtlasHistoryTurn {
  role: "user" | "assistant";
  content: string;
}

export interface AtlasAssistResponse {
  reply_text: string;
  transcript: string | null;
  language: LanguageCode;
  detected_language: string;
  blocked: boolean;
  block_code: string | null;
  refused_off_topic: boolean;
  suggestions?: string[];
  citations: KBCitation[];
  ui_actions: AtlasUiAction[];
  pending_client_actions?: AtlasPendingClientAction[];
  tools_called: string[];
  tool_trace: TraceStep[];
  matched_plots: AtlasMatchedPlotSummary[];
  intake: DocumentIntakeResult | null;
  audit_result: PlotAuditResult | null;
  fix_card: FixCard | null;
  rc123_checklist: RC123Checklist | null;
  watchdog_result: WatchdogSweepResponse | null;
  confirmation_card?: AtlasConfirmationCard | null;
  import_preview?: AtlasImportPreview | null;
  import_summary?: AtlasImportSummary | null;
  draft_plots_review?: AtlasDraftPlotsReview | null;
  proposed_pin?: AtlasProposedPin | null;
  degraded: boolean;
  used_fallback: boolean;
}

export interface AtlasLiveStepEvent {
  step_id: string;
  tool: string;
  state: "running" | "done";
  status?: string;
  label: string;
  summary?: string;
  step?: TraceStep;
}

export interface AtlasDeltaEvent {
  text: string;
  delta: string;
}

export interface AtlasTranscriptEvent {
  transcript: string;
}

export interface AtlasGroupOpenerResponse {
  has_group: boolean;
  batch_id: string | null;
  group_label: string | null;
  opener_text: string;
  suggestions: string[];
  active_plot_count: number;
  ready_green_count: number;
  review_amber_count: number;
  not_ready_red_count: number;
  closest_reserve_plot_ref: string | null;
  closest_reserve_name: string | null;
  closest_reserve_km: number | null;
}

export interface AtlasAssistOptions {
  message?: string | null;
  activeTab: AtlasActiveTab;
  language?: LanguageCode;
  screenContext?: Record<string, unknown>;
  history?: AtlasHistoryTurn[];
  actionResults?: AtlasClientActionResult[];
  confirmationAction?: AtlasConfirmationAction | null;
  idToken?: string | null;
  audioFile?: Blob | null;
  audioFileName?: string;
  documentFile?: File | null;
  files?: File[];
  signal?: AbortSignal;
}

function buildAtlasRequestInit(
  options: AtlasAssistOptions,
  acceptHeader: string,
): { headers: Record<string, string>; body: BodyInit } {
  const headers: Record<string, string> = {
    Accept: acceptHeader,
  };
  if (options.idToken) {
    headers.Authorization = `Bearer ${options.idToken}`;
  }

  const allFiles: File[] = [...(options.files ?? [])];
  if (options.documentFile) {
    allFiles.push(options.documentFile);
  }
  const hasMedia = Boolean(options.audioFile || allFiles.length > 0);
  let body: BodyInit;

  if (hasMedia) {
    if (allFiles.length + (options.audioFile ? 1 : 0) > 6) {
      throw new ApiError(422, "Maximum of 6 attachments allowed per message.");
    }
    if (options.audioFile) {
      if (options.audioFile.size <= 0) {
        throw new ApiError(400, "Attached audio clip is empty.");
      }
      if (options.audioFile.size > MAX_UPLOAD_BYTES) {
        throw new ApiError(413, "Audio attachment exceeds the 5 MB RAM-only upload limit.");
      }
    }
    for (const f of allFiles) {
      if (f.size <= 0) {
        throw new ApiError(400, `Attached file ${f.name} is empty.`);
      }
      if (f.size > MAX_UPLOAD_BYTES) {
        throw new ApiError(413, `${f.name} exceeds the 5 MB RAM-only upload limit.`);
      }
    }
    const formData = new FormData();
    formData.append("active_tab", options.activeTab);
    formData.append("language", options.language ?? "en");
    formData.append("screen_context_json", JSON.stringify(options.screenContext ?? {}));
    if (options.history && options.history.length > 0) {
      formData.append("history_json", JSON.stringify(options.history.slice(-10)));
    }
    if (options.actionResults && options.actionResults.length > 0) {
      formData.append("action_results_json", JSON.stringify(options.actionResults));
    }
    if (options.confirmationAction) {
      formData.append("confirmation_action_json", JSON.stringify(options.confirmationAction));
    }
    if (options.message && options.message.trim()) {
      formData.append("message", options.message.trim());
    }
    if (options.audioFile) {
      const audioType = (options.audioFile.type || "audio/webm").split(";")[0].trim() || "audio/webm";
      const fileObj =
        options.audioFile instanceof File
          ? options.audioFile
          : new File([options.audioFile], options.audioFileName || "voice-note.webm", {
              type: audioType,
            });
      formData.append("audio", fileObj);
    }
    for (const f of allFiles) {
      formData.append("files", f);
    }
    body = formData;
  } else {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify({
      message: options.message?.trim() || null,
      active_tab: options.activeTab,
      language: options.language ?? "en",
      screen_context_json: options.screenContext ?? {},
      history: (options.history ?? []).slice(-10),
      ...(options.actionResults && options.actionResults.length > 0
        ? { action_results: options.actionResults }
        : {}),
      ...(options.confirmationAction
        ? { confirmation_action: options.confirmationAction }
        : {}),
    });
  }

  return { headers, body };
}

export async function assistWithAtlas(
  options: AtlasAssistOptions,
): Promise<AtlasAssistResponse> {
  const { headers, body } = buildAtlasRequestInit(options, "application/json");

  const response = await fetch(`${API_BASE_URL}/atlas/assist`, {
    method: "POST",
    headers,
    body,
    signal: options.signal,
  });

  if (!response.ok) {
    const detail = await parseErrorDetail(
      response,
      `Assistant request failed (status ${response.status}).`,
    );
    throw new ApiError(response.status, detail);
  }

  return (await response.json()) as AtlasAssistResponse;
}

export async function assistWithAtlasStream(
  options: AtlasAssistOptions & {
    onStep?: (step: AtlasLiveStepEvent) => void;
    onDelta?: (delta: AtlasDeltaEvent) => void;
    onTranscript?: (ev: AtlasTranscriptEvent) => void;
  },
): Promise<AtlasAssistResponse> {
  const signal = options.signal;
  const allowFallbackRetry = !options.confirmationAction;
  const { headers, body } = buildAtlasRequestInit(options, "text/event-stream");

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/atlas/assist/stream`, {
      method: "POST",
      headers,
      body,
      signal,
    });
  } catch (err) {
    if (signal?.aborted || !allowFallbackRetry) {
      throw err;
    }
    return assistWithAtlas(options);
  }

  if (!response.ok) {
    if (
      allowFallbackRetry &&
      (response.status === 404 || response.status === 405 || response.status === 501)
    ) {
      return assistWithAtlas(options);
    }
    const detail = await parseErrorDetail(
      response,
      `Assistant request failed (status ${response.status}).`,
    );
    throw new ApiError(response.status, detail);
  }

  const contentType = (response.headers.get("content-type") || "").toLowerCase();
  if (!response.body || (!contentType.includes("text/event-stream") && contentType.includes("application/json"))) {
    if (contentType.includes("application/json")) {
      return (await response.json()) as AtlasAssistResponse;
    }
    if (allowFallbackRetry) {
      return assistWithAtlas(options);
    }
    throw new ApiError(500, "Assistant stream was unavailable.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finalResult: AtlasAssistResponse | null = null;
  let streamErrorDetail: string | null = null;

  const handleFrame = (parsed: { event: string; data: string } | null) => {
    if (!parsed) return;
    if (parsed.event === "step") {
      try {
        const stepEv = JSON.parse(parsed.data) as AtlasLiveStepEvent;
        options.onStep?.(stepEv);
      } catch {
        // Ignore malformed partial step frame.
      }
    } else if (parsed.event === "delta") {
      try {
        const deltaEv = JSON.parse(parsed.data) as AtlasDeltaEvent;
        options.onDelta?.(deltaEv);
      } catch {
        // Ignore malformed partial delta frame.
      }
    } else if (parsed.event === "transcript") {
      try {
        const trEv = JSON.parse(parsed.data) as AtlasTranscriptEvent;
        if (typeof trEv.transcript === "string" && trEv.transcript.trim()) {
          options.onTranscript?.(trEv);
        }
      } catch {
        // Ignore malformed partial transcript frame.
      }
    } else if (parsed.event === "result") {
      finalResult = JSON.parse(parsed.data) as AtlasAssistResponse;
    } else if (parsed.event === "error") {
      try {
        const errObj = JSON.parse(parsed.data) as { detail?: string };
        streamErrorDetail = errObj.detail || "Assistant stream interrupted.";
      } catch {
        streamErrorDetail = "Assistant stream interrupted.";
      }
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (value) {
        buffer += decoder.decode(value, { stream: !done });
        const normalized = buffer.replace(/\r\n/g, "\n");
        const parts = normalized.split("\n\n");
        buffer = parts.pop() ?? "";
        for (const part of parts) {
          handleFrame(parseSseEventBlock(part));
        }
      }
      if (done) {
        if (buffer.trim()) {
          handleFrame(parseSseEventBlock(buffer));
        }
        break;
      }
    }
  } catch (err) {
    if (signal?.aborted) {
      throw err;
    }
    if (!finalResult && allowFallbackRetry) {
      return assistWithAtlas(options);
    }
    if (!finalResult) {
      throw err;
    }
  }

  if (finalResult) {
    return finalResult;
  }
  if (streamErrorDetail && !allowFallbackRetry) {
    throw new ApiError(500, streamErrorDetail);
  }
  if (allowFallbackRetry) {
    return assistWithAtlas(options);
  }
  throw new ApiError(500, streamErrorDetail || "Assistant stream ended without a response.");
}

export async function fetchAtlasGroupOpener(
  idToken: string,
  options?: {
    batchId?: string | null;
    language?: LanguageCode;
    signal?: AbortSignal;
  },
): Promise<AtlasGroupOpenerResponse> {
  const params = new URLSearchParams();
  if (options?.batchId && options.batchId.trim()) {
    params.set("batch_id", options.batchId.trim());
  }
  if (options?.language) {
    params.set("language", options.language);
  }
  const query = params.toString() ? `?${params.toString()}` : "";
  const response = await fetch(`${API_BASE_URL}/atlas/opener${query}`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${idToken}`,
      Accept: "application/json",
    },
    cache: "no-store",
    signal: options?.signal,
  });

  if (!response.ok) {
    const detail = await parseErrorDetail(
      response,
      `Failed to load assistant group opener (status ${response.status}).`,
    );
    throw new ApiError(response.status, detail);
  }

  return (await response.json()) as AtlasGroupOpenerResponse;
}

export interface BenchmarkCategoryScore {
  key: string;
  label: string;
  total: number;
  passed: number;
  failed: number;
  expected_behavior: string;
  avg_latency_ms: number;
}

export interface BenchmarkScorecard {
  suite_name: string;
  rule_pack_id: string;
  rule_pack_version: string;
  generated_at: string;
  gis_mode: "real_hdx_wdpa_strtree" | "synthetic_fallback_strtree";
  hdx_polygon_count: number;
  wdpa_polygon_count: number;
  total_cases: number;
  passed_cases: number;
  failed_cases: number;
  true_positives: number;
  false_positives: number;
  true_negatives: number;
  false_negatives: number;
  precision_pct: number;
  recall_pct: number;
  f1_pct: number;
  exact_verdict_accuracy_pct: number;
  math_error_rate_pct: number;
  pii_leakage_rate_pct: number;
  cross_tenant_isolation_pct: number;
  avg_case_latency_ms: number;
  p95_case_latency_ms: number;
  gis_avg_latency_ms: number;
  total_runtime_ms: number;
  categories: BenchmarkCategoryScore[];
}

export interface RulePackSummary {
  rule_pack_id: string;
  version: string;
  regulation: string;
  country_iso: string;
  country_risk_tier: string;
  cutoff_date: string;
  enforcement_dates: Record<string, string>;
  min_area_ha: number;
  polygon_threshold_ha: number;
  decimal_precision: number;
  rrisl_green_max_kg_ha_yr: number;
  rrisl_amber_max_kg_ha_yr: number;
  hs_nar_required: string[];
  verdict_cases_count: number;
}

export interface PrivacyProcessor {
  name: string;
  purpose: string;
  data_scope: string;
}

export interface PrivacySummary {
  statute: string;
  billed_api_zero_training: boolean;
  ram_only_photos: boolean;
  nic_and_phone_masking: boolean;
  tab1_server_storage: string;
  tab2_tenant_storage: string;
  offline_phone_ttl_hours: number;
  highlights: string[];
  processors: PrivacyProcessor[];
}

export interface RoadmapPhaseItem {
  phase: string;
  status: "Active" | "Planned";
  title: string;
  detail: string;
}

export interface SystemBenchmarkResponse {
  scorecard: BenchmarkScorecard;
  rule_pack: RulePackSummary;
  privacy_notice: PrivacySummary;
  roadmap: RoadmapPhaseItem[];
}

export async function fetchSystemBenchmark(
  signal?: AbortSignal,
): Promise<SystemBenchmarkResponse> {
  const response = await fetch(`${API_BASE_URL}/system/benchmark`, {
    method: "GET",
    headers: { Accept: "application/json" },
    cache: "no-store",
    signal,
  });

  if (!response.ok) {
    const detail = await parseErrorDetail(
      response,
      `Benchmark data unavailable (status ${response.status}).`,
    );
    throw new ApiError(response.status, detail);
  }

  return (await response.json()) as SystemBenchmarkResponse;
}
