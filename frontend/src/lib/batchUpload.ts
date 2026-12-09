import type {
  BackendBatchPlot,
  BatchAuditRequestPayload,
  BatchIntegrityIssue,
  BatchKpis,
  BatchStatusResponse,
  BatchVolumeCheck,
  GeoJsonGeometry,
  VerdictType,
} from "@/lib/api";
import { buildPointGeometry, roundCoord6 } from "@/lib/geo";
import {
  SAMPLE_WATCH_SCENARIOS,
  type SampleScenarioId,
  type WatchPlotRecord,
} from "@/lib/sampleWatchData";

const MAX_BATCH_FILE_BYTES = 5 * 1024 * 1024;
const MAX_BATCH_PLOTS = 50;

export interface WatchBatchView {
  id: string;
  batchLabel: string;
  status: "DRAFT" | "PROCESSING" | "READY" | "APPROVED" | "FAILED";
  isSample: boolean;
  isBackendSynced: boolean;
  hsCode: string;
  naturalRubberPct: number;
  netMassKg: number;
  harvestDays: number;
  narUnits: number | null;
  completedPlots: number;
  totalPlots: number;
  progressPct: number;
  signedByName: string | null;
  signedAt: string | null;
  createdAt?: string | null;
  completedAt?: string | null;
  dossierSha256: string | null;
  errorMessage: string | null;
  kpis: BatchKpis;
  integrityIssues: BatchIntegrityIssue[];
  volumeCheck: BatchVolumeCheck | null;
  plots: WatchPlotRecord[];
}

export function createIdempotencyKey(prefix = "batch"): string {
  const rand =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().slice(0, 12)
      : Math.random().toString(36).slice(2, 14);
  return `${prefix}-${Date.now()}-${rand}`;
}

function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      cells.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function normalizeHeader(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

function parseOptionalFloat(raw: string | undefined): number | null {
  if (!raw) return null;
  const num = Number.parseFloat(raw.trim());
  return Number.isFinite(num) ? num : null;
}

function parseCsvToFeatures(
  csvText: string,
): BatchAuditRequestPayload["plots_geojson"]["features"] {
  const lines = csvText
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (lines.length < 2) {
    throw new Error("CSV file must contain a header row and at least 1 plot row.");
  }

  const headers = splitCsvLine(lines[0]).map(normalizeHeader);
  const idxOf = (...names: string[]) => headers.findIndex((h) => names.includes(h));

  const latIdx = idxOf("lat", "latitude", "y");
  const lonIdx = idxOf("lon", "lng", "long", "longitude", "x");
  if (latIdx === -1 || lonIdx === -1) {
    throw new Error("CSV file must include latitude (lat) and longitude (lon) columns.");
  }

  const refIdx = idxOf("plot_ref", "plot_id", "ref", "name", "id");
  const areaIdx = idxOf("area_ha", "declared_area_ha", "area", "hectares");
  const permitIdx = idxOf("permit_code", "permit_number", "permit");
  const ownerIdx = idxOf("owner_name", "farmer_name", "farmer", "owner");
  const districtIdx = idxOf("district", "deed_district");
  const gnIdx = idxOf("gn_division", "deed_gn", "gn", "village");
  const tierIdx = idxOf("legality_tier", "tier");
  const countryIdx = idxOf("country", "country_iso", "countryofproduction");
  const arpIdx = idxOf("deed_arp", "arp");
  const allocIdx = idxOf("allocated_commodity_mass_kg", "allocated_mass_kg", "mass_kg");

  const dataRows = lines.slice(1);
  if (dataRows.length > MAX_BATCH_PLOTS) {
    throw new Error(`CSV contains ${dataRows.length} rows; Phase 1 supports up to ${MAX_BATCH_PLOTS} plots per batch.`);
  }

  const features: BatchAuditRequestPayload["plots_geojson"]["features"] = [];
  for (let i = 0; i < dataRows.length; i += 1) {
    const row = splitCsvLine(dataRows[i]);
    const lat = parseOptionalFloat(row[latIdx]);
    const lon = parseOptionalFloat(row[lonIdx]);
    if (lat === null || lon === null) {
      throw new Error(`Row ${i + 2} is missing valid numeric lat/lon coordinates.`);
    }
    const areaHa = areaIdx !== -1 ? parseOptionalFloat(row[areaIdx]) : null;
    const tierVal = tierIdx !== -1 ? parseOptionalFloat(row[tierIdx]) : null;
    const allocVal = allocIdx !== -1 ? parseOptionalFloat(row[allocIdx]) : null;

    features.push({
      type: "Feature",
      properties: {
        plot_id: `plot-${i + 1}`,
        plot_ref: refIdx !== -1 && row[refIdx] ? row[refIdx] : `PLOT-${String(i + 1).padStart(3, "0")}`,
        declared_area_ha: areaHa,
        permit_code: permitIdx !== -1 && row[permitIdx] ? row[permitIdx] : null,
        owner_name: ownerIdx !== -1 && row[ownerIdx] ? row[ownerIdx] : null,
        deed_district: districtIdx !== -1 && row[districtIdx] ? row[districtIdx] : null,
        deed_gn: gnIdx !== -1 && row[gnIdx] ? row[gnIdx] : null,
        legality_tier: tierVal && [1, 2, 3].includes(Math.round(tierVal)) ? Math.round(tierVal) : 2,
        country_iso: countryIdx !== -1 && row[countryIdx] ? row[countryIdx] : "LK",
        deed_arp: arpIdx !== -1 && row[arpIdx] ? row[arpIdx] : null,
        allocated_commodity_mass_kg: allocVal,
      },
      geometry: buildPointGeometry(lon, lat),
    });
  }

  return features;
}

function roundGeometryCoords(geom: GeoJsonGeometry): GeoJsonGeometry {
  if (geom.type === "Point") {
    return buildPointGeometry(geom.coordinates[0], geom.coordinates[1]);
  }
  if (geom.type === "Polygon") {
    return {
      type: "Polygon",
      coordinates: geom.coordinates.map((ring) =>
        ring.map((pt) => [roundCoord6(pt[0]), roundCoord6(pt[1])]),
      ),
    };
  }
  return {
    type: "MultiPolygon",
    coordinates: geom.coordinates.map((poly) =>
      poly.map((ring) => ring.map((pt) => [roundCoord6(pt[0]), roundCoord6(pt[1])])),
    ),
  };
}

export const SAMPLE_CSV_COLUMNS = [
  "lat",
  "lon",
  "area_ha",
  "owner_name",
  "plot_ref",
  "district",
  "gn_division",
  "permit_code",
  "legality_tier",
  "deed_arp",
  "allocated_mass_kg",
] as const;

export function buildSamplePlotsCsv(): string {
  return [
    SAMPLE_CSV_COLUMNS.join(","),
    "6.5631,80.1023,1.20,K. Perera,KL-DOD-101,Kalutara,Dodangoda,2018/1/RP/04/S/KL/0088,1,3A 0R 0P,900",
    "6.5442,80.1578,1.45,N. Silva,KL-AGA-102,Kalutara,Agalawatta,2017/2/NP/04/S/KL/0144,1,3A 2R 13P,1100",
  ].join("\n") + "\n";
}

export interface SinglePlotRelayInput {
  geometry: GeoJsonGeometry;
  areaHa: number;
  ownerName: string;
  plotRef?: string;
  legalityTier?: 1 | 2 | 3;
  permitCode?: string;
  district?: string;
  gnDivision?: string;
  allocatedMassKg?: number | null;
}

export function buildSinglePlotFeature(
  input: SinglePlotRelayInput,
): BatchAuditRequestPayload["plots_geojson"]["features"][number] {
  const props: Record<string, unknown> = {
    declared_area_ha: Math.round(Math.max(0.01, input.areaHa) * 10000) / 10000,
    owner_name: input.ownerName.trim(),
    legality_tier: input.legalityTier ?? 2,
    country_iso: "LK",
  };
  if (input.plotRef && input.plotRef.trim()) {
    props.plot_ref = input.plotRef.trim();
  }
  if (input.permitCode && input.permitCode.trim()) {
    props.permit_code = input.permitCode.trim();
  }
  if (input.district && input.district.trim()) {
    props.deed_district = input.district.trim();
  }
  if (input.gnDivision && input.gnDivision.trim()) {
    props.deed_gn = input.gnDivision.trim();
  }
  if (input.allocatedMassKg !== undefined && input.allocatedMassKg !== null && input.allocatedMassKg > 0) {
    props.allocated_commodity_mass_kg = input.allocatedMassKg;
  }

  return {
    type: "Feature",
    properties: props,
    geometry: roundGeometryCoords(input.geometry),
  };
}

export async function parseFileToFeatures(
  file: File,
): Promise<BatchAuditRequestPayload["plots_geojson"]["features"]> {
  if (file.size <= 0) {
    throw new Error(`${file.name} is empty.`);
  }
  if (file.size > MAX_BATCH_FILE_BYTES) {
    throw new Error(`${file.name} exceeds the 5 MB upload limit.`);
  }

  const lower = file.name.toLowerCase();
  const text = await file.text();

  if (lower.endsWith(".csv")) {
    return parseCsvToFeatures(text);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`${file.name} is not valid GeoJSON or CSV.`);
  }
  if (!parsed || typeof parsed !== "object") {
    throw new Error(`${file.name} is empty.`);
  }
  const root = parsed as Record<string, unknown>;
  if (root.type === "FeatureCollection" && Array.isArray(root.features)) {
    if (root.features.length === 0) {
      throw new Error(`${file.name} contains 0 features.`);
    }
    if (root.features.length > MAX_BATCH_PLOTS) {
      throw new Error(
        `${file.name} contains ${root.features.length} plots; Phase 1 supports up to ${MAX_BATCH_PLOTS} plots per group.`,
      );
    }
    return root.features.map((rawFeat, idx) => {
      const feat = rawFeat as {
        type?: string;
        properties?: Record<string, unknown>;
        geometry?: GeoJsonGeometry;
      };
      if (!feat?.geometry || !feat.geometry.type) {
        throw new Error(`${file.name}: feature at index ${idx} is missing a valid geometry.`);
      }
      return {
        type: "Feature",
        properties: { ...(feat.properties || {}) },
        geometry: roundGeometryCoords(feat.geometry),
      };
    });
  }
  if (root.type === "Feature" && root.geometry) {
    return [
      {
        type: "Feature",
        properties: { ...((root.properties as Record<string, unknown>) || {}) },
        geometry: roundGeometryCoords(root.geometry as GeoJsonGeometry),
      },
    ];
  }
  throw new Error(`${file.name}: GeoJSON must be a FeatureCollection or Feature.`);
}

export async function mergeSupplierBatchFiles(
  files: File[],
  options?: {
    label?: string;
    hsCode?: string;
    naturalRubberPct?: number;
    netMassKg?: number;
    harvestDays?: number;
    narUnits?: number | null;
    maxTotalPlots?: number;
  },
): Promise<{
  payload: BatchAuditRequestPayload;
  perFileCounts: { name: string; plotCount: number }[];
  totalPlots: number;
}> {
  if (files.length === 0) {
    throw new Error("Choose at least one GeoJSON or CSV file.");
  }

  const maxTotal = options?.maxTotalPlots ?? MAX_BATCH_PLOTS;
  const mergedFeatures: BatchAuditRequestPayload["plots_geojson"]["features"] = [];
  const perFileCounts: { name: string; plotCount: number }[] = [];

  for (const file of files) {
    const fileFeatures = await parseFileToFeatures(file);
    perFileCounts.push({ name: file.name, plotCount: fileFeatures.length });
    mergedFeatures.push(...fileFeatures);
    if (mergedFeatures.length > maxTotal) {
      throw new Error(
        `Combined files contain ${mergedFeatures.length} plots; this group can hold up to ${maxTotal} more plots (Phase 1 cap: ${MAX_BATCH_PLOTS}).`,
      );
    }
  }

  const fallbackLabel =
    files.length === 1
      ? files[0].name.replace(/\.(geo)?json$|\.csv$/i, "").trim()
      : `${files.length} files (${mergedFeatures.length} plots)`;
  const label = (options?.label?.trim() || fallbackLabel || "Supplier Group").slice(0, 120);
  const pct = options?.naturalRubberPct ?? 100;

  return {
    payload: {
      idempotency_key: createIdempotencyKey("upload"),
      label,
      is_sample: false,
      plots_geojson: {
        type: "FeatureCollection",
        features: mergedFeatures,
      },
      hs_code: options?.hsCode ?? "4001",
      net_mass_kg: options?.netMassKg ?? Math.max(1000, mergedFeatures.length * 1000),
      commodity_content_ratio: Math.min(1, Math.max(0.01, pct / 100)),
      harvest_days: options?.harvestDays ?? 365,
      supplementary_unit_value: options?.narUnits ?? null,
    },
    perFileCounts,
    totalPlots: mergedFeatures.length,
  };
}

export async function parseSupplierBatchFile(
  file: File,
  options?: {
    hsCode?: string;
    naturalRubberPct?: number;
    netMassKg?: number;
    harvestDays?: number;
    narUnits?: number | null;
  },
): Promise<BatchAuditRequestPayload> {
  const { payload } = await mergeSupplierBatchFiles([file], options);
  return payload;
}

export function buildSampleBatchAuditRequest(
  scenarioId: SampleScenarioId,
): BatchAuditRequestPayload {
  const scenario = SAMPLE_WATCH_SCENARIOS[scenarioId];
  return {
    idempotency_key: createIdempotencyKey(`sample-${scenarioId}`),
    label: scenario.batchLabel,
    is_sample: true,
    plots_geojson: {
      type: "FeatureCollection",
      features: scenario.plots.map((plot) => ({
        type: "Feature",
        properties: {
          plot_id: plot.id,
          plot_ref: plot.plotRef,
          owner_name: plot.farmerName,
          deed_district: plot.district,
          deed_gn: plot.gnDivision,
          declared_area_ha: plot.areaHa,
          deed_arp: plot.arpDisplay.split(" (")[0],
          permit_code: plot.permitCode,
          legality_tier: 1,
          country_iso: "LK",
        },
        geometry: plot.geometry,
      })),
    },
    hs_code: scenario.hsCode,
    net_mass_kg: scenario.netMassKg,
    commodity_content_ratio: Math.min(1, Math.max(0.01, scenario.naturalRubberPct / 100)),
    harvest_days: scenario.harvestDays,
    supplementary_unit_value: scenario.narUnits,
  };
}

function mapBackendPlotToRecord(plot: BackendBatchPlot): WatchPlotRecord {
  const geom: GeoJsonGeometry = plot.geometry ?? {
    type: "Point",
    coordinates: [80.12, 6.58],
  };
  const areaHa = Number.isFinite(plot.area_ha) ? plot.area_ha : 0;
  return {
    id: plot.plot_id,
    plotRef: plot.plot_ref,
    farmerName: plot.owner_name || "Unnamed grower",
    nicMasked: "Masked under PDPA",
    district: plot.district || "Unknown",
    gnDivision: plot.admin_unit || "Unknown",
    dsDivision: plot.ds_division || "",
    areaHa,
    arpDisplay: plot.arp_display || `${areaHa.toFixed(2)} ha`,
    permitCode: plot.permit_code,
    permitType: plot.permit_type,
    replantingYear: plot.replanting_year,
    geometry: geom,
    wdpaOverlap: Boolean(plot.wdpa_overlap),
    nearestReserveKm: plot.nearest_reserve_km ?? 99.9,
    nearestReserveName: plot.nearest_reserve_name || "Sri Lanka Protected Reserve",
    baseline2020Forest: Boolean(plot.baseline_2020_forest),
    post2020LossHa: plot.post_2020_loss_ha ?? 0,
    lossYear: plot.loss_year,
    verdict: plot.verdict as VerdictType,
    verdictRuleId: plot.verdict_rule_id,
    uiLabel: plot.ui_label,
    explanation: plot.explanation,
    replantingConfirmed: plot.officer_override === "CONFIRMED_REPLANTING",
    removedFromShipment: Boolean(plot.removed_from_shipment),
    allocatedDryKg: plot.allocated_commodity_mass_kg ?? 0,
    thumb2020Url: plot.thumb_2020_url ?? null,
    thumb2026Url: plot.thumb_2026_url ?? null,
    cloudFallbackNote: plot.cloud_fallback_note ?? null,
    photoObservationNote: plot.photo_observation_note ?? null,
    photoCanopyAssessment: plot.photo_canopy_assessment ?? null,
    officerNote: plot.officer_note ?? null,
    traceSteps: (plot.trace_steps || []).map((s) => ({
      level: s.level,
      title: s.title,
      summary: s.summary,
      latencyMs: s.latency_ms,
    })),
  };
}

export function mapBatchStatusToViewModel(res: BatchStatusResponse): WatchBatchView {
  return {
    id: res.batch_id,
    batchLabel: res.label || res.batch_id,
    status: res.status,
    isSample: Boolean(res.is_sample),
    isBackendSynced: true,
    hsCode: res.hs_code || "4001",
    naturalRubberPct: Math.round((res.commodity_content_ratio || 1) * 100),
    netMassKg: res.net_mass_kg || 0,
    harvestDays: res.harvest_days || 365,
    narUnits: res.supplementary_unit_value ?? null,
    completedPlots: res.completed_plots,
    totalPlots: res.total_plots,
    progressPct: res.progress_pct,
    signedByName: res.signed_by_name,
    signedAt: res.signed_at,
    createdAt: res.created_at ?? null,
    completedAt: res.completed_at ?? null,
    dossierSha256: res.dossier_sha256,
    errorMessage: res.error_message ?? null,
    kpis: res.kpis,
    integrityIssues: res.integrity_issues || [],
    volumeCheck: res.volume_check || null,
    plots: (res.plots || []).map(mapBackendPlotToRecord),
  };
}
