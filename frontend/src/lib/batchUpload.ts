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
import { buildPointGeometry, buildPolygonGeometry, roundCoord6 } from "@/lib/geo";
import {
  SAMPLE_WATCH_SCENARIOS,
  type SampleScenarioId,
  type WatchPlotRecord,
} from "@/lib/sampleWatchData";

const MAX_BATCH_FILE_BYTES = 5 * 1024 * 1024;
const MAX_BATCH_PLOTS = 50;
const MAX_RAW_CSV_ROWS = 2500;
const WKT_POLYGON_RE = /^\s*POLYGON\s*\(([\s\S]+)\)\s*$/i;
const WKT_RING_RE = /\(([^()]+)\)/g;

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

function parseCsvRows(csvText: string): string[][] {
  const text = csvText.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      row.push(current.trim());
      current = "";
    } else if ((ch === "\r" || ch === "\n") && !inQuotes) {
      if (ch === "\r" && text[i + 1] === "\n") {
        i += 1;
      }
      row.push(current.trim());
      if (row.some((cell) => cell.length > 0)) {
        rows.push(row);
      }
      row = [];
      current = "";
    } else {
      current += ch;
    }
  }
  row.push(current.trim());
  if (row.some((cell) => cell.length > 0)) {
    rows.push(row);
  }
  return rows;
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

function isSlLatLonPair(a: number, b: number): boolean {
  return a >= 5.0 && a <= 10.5 && b >= 79.0 && b <= 82.5;
}

function isValidLonLat(lon: number, lat: number): boolean {
  return lon >= -180 && lon <= 180 && lat >= -90 && lat <= 90;
}

function countDistinctVertices(ring: number[][]): number {
  const seen = new Set<string>();
  for (const pt of ring) {
    seen.add(`${roundCoord6(pt[0])},${roundCoord6(pt[1])}`);
  }
  return seen.size;
}

function finalizeRing(
  rawRing: number[][],
  allowSlSwap: boolean,
): number[][] {
  if (rawRing.length === 0) {
    throw new Error("Polygon ring is empty.");
  }
  const shouldSwap =
    allowSlSwap && rawRing.every((pt) => isSlLatLonPair(pt[0], pt[1]));
  const rounded: number[][] = [];
  for (const pt of rawRing) {
    const lon = shouldSwap ? pt[1] : pt[0];
    const lat = shouldSwap ? pt[0] : pt[1];
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || !isValidLonLat(lon, lat)) {
      throw new Error(`Coordinate out of range (lon=${lon}, lat=${lat}).`);
    }
    rounded.push([roundCoord6(lon), roundCoord6(lat)]);
  }
  if (countDistinctVertices(rounded) < 3) {
    throw new Error("Polygon must contain at least 3 distinct vertices.");
  }
  const first = rounded[0];
  const last = rounded[rounded.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    rounded.push([first[0], first[1]]);
  }
  return rounded;
}

function parseJsonRingCoords(rawRing: unknown): number[][] {
  if (!Array.isArray(rawRing) || rawRing.length < 3) {
    throw new Error("Polygon ring must be a coordinate list with at least 3 points.");
  }
  const pts: number[][] = [];
  for (const item of rawRing) {
    if (!Array.isArray(item) || item.length < 2) {
      throw new Error("Each polygon vertex must be a [lon, lat] numeric pair.");
    }
    const x = Number(item[0]);
    const y = Number(item[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      throw new Error("Polygon vertex contains non-numeric coordinates.");
    }
    pts.push([x, y]);
  }
  return finalizeRing(pts, true);
}

function parseInlinePolygonCell(rawCell: string): GeoJsonGeometry {
  const text = rawCell.trim();
  if (!text) {
    throw new Error("Polygon cell is empty.");
  }

  if (text.toUpperCase().startsWith("POLYGON")) {
    const wktMatch = WKT_POLYGON_RE.exec(text);
    if (!wktMatch) {
      throw new Error("Invalid WKT POLYGON syntax. Expected POLYGON((lon lat, ...)).");
    }
    const ringsRaw: string[] = [];
    let match: RegExpExecArray | null;
    WKT_RING_RE.lastIndex = 0;
    while ((match = WKT_RING_RE.exec(wktMatch[1])) !== null) {
      ringsRaw.push(match[1]);
    }
    if (ringsRaw.length === 0) {
      throw new Error("WKT POLYGON contains no coordinate rings.");
    }
    const rings = ringsRaw.map((ringText) => {
      const pts = ringText.split(",").map((pair) => {
        const tokens = pair.trim().split(/\s+/);
        if (tokens.length < 2) {
          throw new Error("WKT POLYGON vertex must have 'lon lat' values.");
        }
        const lon = Number.parseFloat(tokens[0]);
        const lat = Number.parseFloat(tokens[1]);
        if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
          throw new Error("WKT POLYGON contains non-numeric coordinates.");
        }
        return [lon, lat];
      });
      return finalizeRing(pts, false);
    });
    return buildPolygonGeometry(rings);
  }

  if (text.startsWith("{") || text.startsWith("[")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error("Invalid JSON syntax in polygon column.");
    }
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      let obj = parsed as Record<string, unknown>;
      if (obj.type === "Feature" && obj.geometry && typeof obj.geometry === "object") {
        obj = obj.geometry as Record<string, unknown>;
      }
      if (obj.type === "Polygon" && Array.isArray(obj.coordinates) && obj.coordinates.length > 0) {
        return {
          type: "Polygon",
          coordinates: obj.coordinates.map((ring) => parseJsonRingCoords(ring)),
        };
      }
      if (
        obj.type === "MultiPolygon" &&
        Array.isArray(obj.coordinates) &&
        obj.coordinates.length > 0
      ) {
        return {
          type: "MultiPolygon",
          coordinates: obj.coordinates.map((poly) => {
            if (!Array.isArray(poly) || poly.length === 0) {
              throw new Error("Invalid GeoJSON MultiPolygon structure.");
            }
            return poly.map((ring) => parseJsonRingCoords(ring));
          }),
        };
      }
      throw new Error("JSON polygon object must be a GeoJSON Polygon or MultiPolygon.");
    }
    if (Array.isArray(parsed) && parsed.length > 0) {
      const first = parsed[0];
      if (Array.isArray(first) && first.length > 0 && Array.isArray(first[0])) {
        return {
          type: "Polygon",
          coordinates: parsed.map((ring) => parseJsonRingCoords(ring)),
        };
      }
      return {
        type: "Polygon",
        coordinates: [parseJsonRingCoords(parsed)],
      };
    }
    throw new Error("JSON polygon cell is empty or invalid.");
  }

  if (text.includes(";")) {
    const rawPairs = text
      .split(";")
      .map((seg) => seg.trim())
      .filter((seg) => seg.length > 0);
    if (rawPairs.length < 3) {
      throw new Error("Semicolon coordinate list must contain at least 3 lat,lon pairs.");
    }
    const pts: number[][] = [];
    for (const seg of rawPairs) {
      const parts = seg.split(",").map((p) => p.trim());
      if (parts.length < 2) {
        throw new Error(`Invalid lat,lon pair '${seg}' in polygon column.`);
      }
      const lat = Number.parseFloat(parts[0]);
      const lon = Number.parseFloat(parts[1]);
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || !isValidLonLat(lon, lat)) {
        throw new Error(`Invalid coordinates in pair '${seg}'.`);
      }
      pts.push([roundCoord6(lon), roundCoord6(lat)]);
    }
    if (countDistinctVertices(pts) < 3) {
      throw new Error("Polygon must contain at least 3 distinct vertices.");
    }
    return buildPolygonGeometry([pts]);
  }

  throw new Error(
    "Unrecognized polygon format. Use WKT POLYGON((...)), GeoJSON/JSON array, or semicolon lat,lon pairs.",
  );
}

function mergePlotProps(
  base: Record<string, unknown>,
  extra: Record<string, unknown>,
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...base };
  for (const [key, val] of Object.entries(extra)) {
    if (val === null || val === undefined || val === "") continue;
    const current = merged[key];
    if (current === null || current === undefined || current === "") {
      merged[key] = val;
    }
  }
  return merged;
}

function parseOptionalReplantingYear(raw: string | undefined): number | null {
  if (!raw) return null;
  const num = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(num) || num < 1950 || num > 2100) return null;
  return num;
}

function parseCsvToFeatures(
  csvText: string,
): BatchAuditRequestPayload["plots_geojson"]["features"] {
  const rows = parseCsvRows(csvText);

  if (rows.length < 2) {
    throw new Error("CSV file must contain a header row and at least 1 plot row.");
  }

  const dataRows = rows.slice(1);
  if (dataRows.length > MAX_RAW_CSV_ROWS) {
    throw new Error(
      `CSV contains ${dataRows.length} rows; maximum allowed is ${MAX_RAW_CSV_ROWS} raw rows.`,
    );
  }

  const headers = rows[0].map(normalizeHeader);
  const idxOf = (...names: string[]) => headers.findIndex((h) => names.includes(h));

  const latIdx = idxOf("lat", "latitude", "y");
  const lonIdx = idxOf("lon", "lng", "long", "longitude", "x");
  const polyIdx = idxOf("polygon", "coordinates", "coords", "wkt", "geometry", "boundary");
  if ((latIdx === -1 || lonIdx === -1) && polyIdx === -1) {
    throw new Error(
      "CSV file must include latitude/longitude (lat, lon) or polygon/coordinates columns.",
    );
  }

  const refIdx = idxOf("plot_ref", "plot_id", "ref", "name", "id");
  const orderIdx = idxOf("vertex_order", "point_order", "seq", "order");
  const areaIdx = idxOf("area_ha", "declared_area_ha", "area", "hectares");
  const permitIdx = idxOf("permit_code", "permit_number", "permit");
  const replantingIdx = idxOf("replanting_year");
  const ownerIdx = idxOf("owner_name", "farmer_name", "farmer", "owner");
  const districtIdx = idxOf("district", "deed_district");
  const gnIdx = idxOf("gn_division", "deed_gn", "gn", "village");
  const tierIdx = idxOf("legality_tier", "tier");
  const countryIdx = idxOf("country", "country_iso", "countryofproduction");
  const arpIdx = idxOf("deed_arp", "arp");
  const allocIdx = idxOf("allocated_commodity_mass_kg", "allocated_mass_kg", "mass_kg");

  const cell = (row: string[], idx: number): string =>
    idx >= 0 && idx < row.length ? row[idx].trim() : "";

  const buildProps = (row: string[], rawRef: string): Record<string, unknown> => {
    const areaHa = areaIdx !== -1 ? parseOptionalFloat(cell(row, areaIdx)) : null;
    const tierVal = tierIdx !== -1 ? parseOptionalFloat(cell(row, tierIdx)) : null;
    const allocVal = allocIdx !== -1 ? parseOptionalFloat(cell(row, allocIdx)) : null;
    const replantingYear =
      replantingIdx !== -1 ? parseOptionalReplantingYear(cell(row, replantingIdx)) : null;
    const props: Record<string, unknown> = {
      plot_ref: rawRef || null,
      declared_area_ha: areaHa,
      permit_code: permitIdx !== -1 && cell(row, permitIdx) ? cell(row, permitIdx) : null,
      owner_name: ownerIdx !== -1 && cell(row, ownerIdx) ? cell(row, ownerIdx) : null,
      deed_district: districtIdx !== -1 && cell(row, districtIdx) ? cell(row, districtIdx) : null,
      deed_gn: gnIdx !== -1 && cell(row, gnIdx) ? cell(row, gnIdx) : null,
      legality_tier: tierVal && [1, 2, 3].includes(Math.round(tierVal)) ? Math.round(tierVal) : 2,
      country_iso: countryIdx !== -1 && cell(row, countryIdx) ? cell(row, countryIdx) : "LK",
      deed_arp: arpIdx !== -1 && cell(row, arpIdx) ? cell(row, arpIdx) : null,
      allocated_commodity_mass_kg: allocVal,
    };
    if (replantingYear !== null) {
      props.replanting_year = replantingYear;
    }
    return props;
  };

  type GroupedEntry = {
    rowNum: number;
    order: number | null;
    lon: number;
    lat: number;
    props: Record<string, unknown>;
  };

  const slots: Array<
    | { kind: "feature"; geometry: GeoJsonGeometry; props: Record<string, unknown> }
    | { kind: "group"; refKey: string }
  > = [];
  const groups = new Map<string, GroupedEntry[]>();

  for (let i = 0; i < dataRows.length; i += 1) {
    const rowNum = i + 2;
    const row = dataRows[i];
    const rawRef = refIdx !== -1 ? cell(row, refIdx) : "";
    const polyCell = polyIdx !== -1 ? cell(row, polyIdx) : "";

    if (polyCell) {
      let geom: GeoJsonGeometry;
      try {
        geom = parseInlinePolygonCell(polyCell);
      } catch (err) {
        const reason = err instanceof Error ? err.message : "Invalid polygon coordinates.";
        throw new Error(`Row ${rowNum}: ${reason}`);
      }
      slots.push({ kind: "feature", geometry: geom, props: buildProps(row, rawRef) });
      continue;
    }

    if (latIdx === -1 || lonIdx === -1) {
      throw new Error(`Row ${rowNum} is missing polygon coordinates and no lat/lon columns exist.`);
    }

    const lat = parseOptionalFloat(cell(row, latIdx));
    const lon = parseOptionalFloat(cell(row, lonIdx));
    if (lat === null || lon === null || !isValidLonLat(lon, lat)) {
      throw new Error(`Row ${rowNum} is missing valid numeric lat/lon coordinates.`);
    }

    const props = buildProps(row, rawRef);
    const orderVal = orderIdx !== -1 ? parseOptionalFloat(cell(row, orderIdx)) : null;

    if (rawRef) {
      if (!groups.has(rawRef)) {
        groups.set(rawRef, []);
        slots.push({ kind: "group", refKey: rawRef });
      }
      groups.get(rawRef)!.push({ rowNum, order: orderVal, lon, lat, props });
    } else {
      slots.push({ kind: "feature", geometry: buildPointGeometry(lon, lat), props });
    }
  }

  const features: BatchAuditRequestPayload["plots_geojson"]["features"] = [];
  for (let i = 0; i < slots.length; i += 1) {
    const slot = slots[i];
    let geometry: GeoJsonGeometry;
    let props: Record<string, unknown>;

    if (slot.kind === "feature") {
      geometry = slot.geometry;
      props = slot.props;
    } else {
      const entries = groups.get(slot.refKey) ?? [];
      if (entries.length === 1) {
        geometry = buildPointGeometry(entries[0].lon, entries[0].lat);
        props = entries[0].props;
      } else {
        const hasOrder = entries.some((e) => e.order !== null);
        const ordered = hasOrder
          ? [...entries].sort((a, b) => {
              const oa = a.order ?? Number.POSITIVE_INFINITY;
              const ob = b.order ?? Number.POSITIVE_INFINITY;
              return oa !== ob ? oa - ob : a.rowNum - b.rowNum;
            })
          : entries;
        props = {};
        const pts: number[][] = [];
        for (const entry of ordered) {
          props = mergePlotProps(props, entry.props);
          pts.push([entry.lon, entry.lat]);
        }
        try {
          geometry = buildPolygonGeometry([finalizeRing(pts, false)]);
        } catch (err) {
          const reason =
            err instanceof Error && err.message.trim()
              ? err.message
              : "Grouped polygon rows require at least 3 distinct vertices.";
          throw new Error(`Row ${entries[0].rowNum} (${slot.refKey}): ${reason}`);
        }
      }
    }

    const plotIndex = features.length + 1;
    props.plot_id = `plot-${plotIndex}`;
    if (!props.plot_ref) {
      props.plot_ref = `PLOT-${String(plotIndex).padStart(3, "0")}`;
    }

    features.push({
      type: "Feature",
      properties: props,
      geometry,
    });
  }

  if (features.length > MAX_BATCH_PLOTS) {
    throw new Error(
      `CSV contains ${features.length} plots; Phase 1 supports up to ${MAX_BATCH_PLOTS} plots per batch.`,
    );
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
  "polygon",
] as const;

export function buildSamplePlotsCsv(): string {
  return [
    SAMPLE_CSV_COLUMNS.join(","),
    "6.5631,80.1023,1.20,K. Perera,KL-DOD-101,Kalutara,Dodangoda,2018/1/RP/04/S/KL/0088,1,3A 0R 0P,900,",
    "6.5442,80.1578,1.45,N. Silva,KL-AGA-102,Kalutara,Agalawatta,2017/2/NP/04/S/KL/0144,1,3A 2R 13P,1100,",
  ].join("\n") + "\n";
}

export interface SinglePlotRelayInput {
  geometry: GeoJsonGeometry;
  areaHa: number;
  ownerName: string;
  plotRef?: string;
  legalityTier?: 1 | 2 | 3;
  permitCode?: string;
  replantingYear?: number | null;
  deedArp?: string;
  acres?: number | null;
  roods?: number | null;
  perches?: number | null;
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
  if (
    typeof input.replantingYear === "number" &&
    Number.isFinite(input.replantingYear) &&
    input.replantingYear >= 1950 &&
    input.replantingYear <= 2100
  ) {
    props.replanting_year = Math.round(input.replantingYear);
  }
  if (input.deedArp && input.deedArp.trim()) {
    props.deed_arp = input.deedArp.trim();
  }
  if (typeof input.acres === "number" && Number.isFinite(input.acres) && input.acres >= 0) {
    props.acres = input.acres;
  }
  if (typeof input.roods === "number" && Number.isFinite(input.roods) && input.roods >= 0) {
    props.roods = input.roods;
  }
  if (typeof input.perches === "number" && Number.isFinite(input.perches) && input.perches >= 0) {
    props.perches = input.perches;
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

export function mergePlotImageryThumbnails(
  plots: WatchPlotRecord[],
  plotId: string,
  thumbs: { thumb_2020_url?: string | null; thumb_2026_url?: string | null },
): WatchPlotRecord[] {
  const next2020 = thumbs.thumb_2020_url || null;
  const next2026 = thumbs.thumb_2026_url || null;
  if (!next2020 && !next2026) {
    return plots;
  }
  let changed = false;
  const updated = plots.map((plot) => {
    if (plot.id !== plotId) return plot;
    const merged2020 = next2020 ?? plot.thumb2020Url ?? null;
    const merged2026 = next2026 ?? plot.thumb2026Url ?? null;
    if (merged2020 === (plot.thumb2020Url ?? null) && merged2026 === (plot.thumb2026Url ?? null)) {
      return plot;
    }
    changed = true;
    return {
      ...plot,
      thumb2020Url: merged2020,
      thumb2026Url: merged2026,
    };
  });
  return changed ? updated : plots;
}
