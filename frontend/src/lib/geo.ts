import type { GeoJsonGeometry, GnCentroid, PointGeometry, PolygonGeometry } from "@/lib/api";

const EARTH_RADIUS_M = 6378137;

export function roundCoord6(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

export function buildPointGeometry(lon: number, lat: number): PointGeometry {
  return {
    type: "Point",
    coordinates: [roundCoord6(lon), roundCoord6(lat)],
  };
}

function closeRing6(ring: number[][]): number[][] {
  const rounded = ring
    .filter((pt) => pt.length >= 2 && Number.isFinite(pt[0]) && Number.isFinite(pt[1]))
    .map((pt) => [roundCoord6(pt[0]), roundCoord6(pt[1])]);

  if (rounded.length < 3) {
    return rounded;
  }

  const first = rounded[0];
  const last = rounded[rounded.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    rounded.push([first[0], first[1]]);
  }
  return rounded;
}

export function buildPolygonGeometry(rings: number[][][]): PolygonGeometry {
  return {
    type: "Polygon",
    coordinates: rings.map(closeRing6),
  };
}

function ringAreaSqMeters(ring: number[][]): number {
  if (ring.length < 4) return 0;
  let total = 0;
  const degToRad = Math.PI / 180;
  for (let i = 0; i < ring.length - 1; i += 1) {
    const [lon1, lat1] = ring[i];
    const [lon2, lat2] = ring[i + 1];
    total +=
      (lon2 - lon1) *
      degToRad *
      (2 + Math.sin(lat1 * degToRad) + Math.sin(lat2 * degToRad));
  }
  return Math.abs((total * EARTH_RADIUS_M * EARTH_RADIUS_M) / 2);
}

/**
 * Client-side preview estimate only; authoritative WGS84 geodesic area is computed by Python.
 */
export function estimatePolygonAreaHa(geometry: GeoJsonGeometry): number | null {
  if (geometry.type === "Point") return null;
  if (geometry.type === "Polygon") {
    const outer = geometry.coordinates[0];
    if (!outer) return null;
    const m2 = ringAreaSqMeters(outer);
    return Math.round((m2 / 10_000) * 100) / 100;
  }
  if (geometry.type === "MultiPolygon") {
    const totalM2 = geometry.coordinates.reduce((sum, poly) => {
      const outer = poly[0];
      return sum + (outer ? ringAreaSqMeters(outer) : 0);
    }, 0);
    return Math.round((totalM2 / 10_000) * 100) / 100;
  }
  return null;
}

export function getGeometryCenter(geometry: GeoJsonGeometry): { lat: number; lon: number } {
  if (geometry.type === "Point") {
    return { lon: geometry.coordinates[0], lat: geometry.coordinates[1] };
  }
  const ring =
    geometry.type === "Polygon"
      ? geometry.coordinates[0] ?? []
      : geometry.coordinates[0]?.[0] ?? [];
  if (ring.length === 0) {
    return { lat: 6.58, lon: 80.12 };
  }
  let sumLon = 0;
  let sumLat = 0;
  const count =
    ring.length > 1 &&
    ring[0][0] === ring[ring.length - 1][0] &&
    ring[0][1] === ring[ring.length - 1][1]
      ? ring.length - 1
      : ring.length;
  for (let i = 0; i < count; i += 1) {
    sumLon += ring[i][0];
    sumLat += ring[i][1];
  }
  return {
    lat: roundCoord6(sumLat / count),
    lon: roundCoord6(sumLon / count),
  };
}

export interface ParsedMapUpload {
  geometry: GeoJsonGeometry;
  declaredAreaHa: number | null;
  center: { lat: number; lon: number };
}

function extractDeclaredArea(props: unknown): number | null {
  if (!props || typeof props !== "object") return null;
  const record = props as Record<string, unknown>;
  for (const key of ["declared_area_ha", "area_ha", "hectares", "area"]) {
    const raw = record[key];
    if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
      return Math.round(raw * 100) / 100;
    }
    if (typeof raw === "string") {
      const parsed = Number.parseFloat(raw);
      if (Number.isFinite(parsed) && parsed > 0) {
        return Math.round(parsed * 100) / 100;
      }
    }
  }
  return null;
}

function normalizeGeoJsonGeometry(raw: unknown): GeoJsonGeometry | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  if (obj.type === "Point" && Array.isArray(obj.coordinates) && obj.coordinates.length >= 2) {
    const lon = Number(obj.coordinates[0]);
    const lat = Number(obj.coordinates[1]);
    if (Number.isFinite(lon) && Number.isFinite(lat)) {
      return buildPointGeometry(lon, lat);
    }
  }
  if (obj.type === "Polygon" && Array.isArray(obj.coordinates)) {
    const rings = obj.coordinates as number[][][];
    if (rings.length > 0 && Array.isArray(rings[0]) && rings[0].length >= 3) {
      return buildPolygonGeometry(rings);
    }
  }
  if (obj.type === "MultiPolygon" && Array.isArray(obj.coordinates)) {
    const polys = obj.coordinates as number[][][][];
    if (polys.length > 0) {
      return {
        type: "MultiPolygon",
        coordinates: polys.map((poly) => poly.map(closeRing6)),
      };
    }
  }
  return null;
}

function parseKmlCoordinateTuples(rawText: string): number[][] {
  return rawText
    .trim()
    .split(/\s+/)
    .map((token) => {
      const parts = token.split(",");
      if (parts.length < 2) return null;
      const lon = Number.parseFloat(parts[0]);
      const lat = Number.parseFloat(parts[1]);
      if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
      return [roundCoord6(lon), roundCoord6(lat)];
    })
    .filter((pt): pt is number[] => pt !== null);
}

const MAX_MAP_UPLOAD_BYTES = 5 * 1024 * 1024;

export async function parseUploadedMapFile(file: File): Promise<ParsedMapUpload> {
  if (file.size <= 0) {
    throw new Error("Uploaded map file is empty.");
  }
  if (file.size > MAX_MAP_UPLOAD_BYTES) {
    throw new Error("Map file exceeds the 5 MB upload limit.");
  }
  const lowerName = file.name.toLowerCase();
  const text = await file.text();

  if (lowerName.endsWith(".kml")) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(text, "application/xml");
    const parserError = doc.querySelector("parsererror");
    if (parserError) {
      throw new Error("Could not read KML XML file.");
    }

    const polyCoordsEl = doc.querySelector("Polygon outerBoundaryIs LinearRing coordinates");
    if (polyCoordsEl?.textContent) {
      const ring = parseKmlCoordinateTuples(polyCoordsEl.textContent);
      if (ring.length >= 3) {
        const geometry = buildPolygonGeometry([ring]);
        return {
          geometry,
          declaredAreaHa: estimatePolygonAreaHa(geometry),
          center: getGeometryCenter(geometry),
        };
      }
    }

    const pointCoordsEl = doc.querySelector("Point coordinates");
    if (pointCoordsEl?.textContent) {
      const pts = parseKmlCoordinateTuples(pointCoordsEl.textContent);
      if (pts.length >= 1) {
        const geometry = buildPointGeometry(pts[0][0], pts[0][1]);
        return {
          geometry,
          declaredAreaHa: null,
          center: getGeometryCenter(geometry),
        };
      }
    }

    throw new Error("No valid Point or Polygon coordinates found in KML file.");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("Uploaded file is not valid GeoJSON or KML.");
  }

  if (!parsed || typeof parsed !== "object") {
    throw new Error("Uploaded GeoJSON is empty.");
  }

  const root = parsed as Record<string, unknown>;
  let rawGeom: unknown = root;
  let props: unknown = null;

  if (root.type === "FeatureCollection" && Array.isArray(root.features) && root.features.length > 0) {
    const first = root.features[0] as Record<string, unknown>;
    rawGeom = first?.geometry;
    props = first?.properties;
  } else if (root.type === "Feature") {
    rawGeom = root.geometry;
    props = root.properties;
  }

  const geometry = normalizeGeoJsonGeometry(rawGeom);
  if (!geometry) {
    throw new Error("GeoJSON must contain a Point, Polygon, or MultiPolygon geometry.");
  }

  const declaredAreaHa =
    extractDeclaredArea(props) ??
    (geometry.type !== "Point" ? estimatePolygonAreaHa(geometry) : null);

  return {
    geometry,
    declaredAreaHa,
    center: getGeometryCenter(geometry),
  };
}

export function formatAreaHa(ha: number | null | undefined): string {
  if (ha === null || ha === undefined || !Number.isFinite(ha)) return "--";
  return `${ha.toFixed(2)} ha`;
}

export function formatArpDisplay(
  acres: number | null | undefined,
  roods: number | null | undefined,
  perches: number | null | undefined,
  ha: number | null | undefined,
): string {
  const a = acres ?? 0;
  const r = roods ?? 0;
  const p = perches ?? 0;
  if (a === 0 && r === 0 && p === 0) {
    return formatAreaHa(ha);
  }
  const pStr = Number.isInteger(p) ? String(p) : p.toFixed(1).replace(/\.0$/, "");
  const arpLabel = `${a}A ${r}R ${pStr}P`;
  if (ha !== null && ha !== undefined && Number.isFinite(ha)) {
    return `${arpLabel} (${ha.toFixed(2)} ha)`;
  }
  return arpLabel;
}

export function formatKg(kg: number | null | undefined): string {
  if (kg === null || kg === undefined || !Number.isFinite(kg)) return "--";
  return `${Math.round(kg).toLocaleString("en-US")} kg`;
}

export function formatReserveDistance(
  km: number | null | undefined,
  reserveName: string | null | undefined,
  overlap: boolean,
): string {
  if (overlap) {
    return reserveName ? `0.0 km (Overlap with ${reserveName})` : "0.0 km (Overlap)";
  }
  if (km === null || km === undefined || !Number.isFinite(km)) return "--";
  const label = `${km.toFixed(1)} km`;
  return reserveName ? `${label} from ${reserveName}` : label;
}

export const OFFLINE_VILLAGE_CENTROIDS: GnCentroid[] = [
  {
    gn_division: "Dodangoda",
    ds_division: "Dodangoda",
    district: "Kalutara",
    province: "Western",
    adm4_pcode: "LK1321010",
    center_lat: 6.5554,
    center_lon: 80.0297,
  },
  {
    gn_division: "Agalawatta",
    ds_division: "Agalawatta",
    district: "Kalutara",
    province: "Western",
    adm4_pcode: "LK1324010",
    center_lat: 6.5442,
    center_lon: 80.1578,
  },
  {
    gn_division: "Matugama",
    ds_division: "Matugama",
    district: "Kalutara",
    province: "Western",
    adm4_pcode: "LK1327010",
    center_lat: 6.5233,
    center_lon: 80.1144,
  },
  {
    gn_division: "Bulathsinhala",
    ds_division: "Bulathsinhala",
    district: "Kalutara",
    province: "Western",
    adm4_pcode: "LK1318010",
    center_lat: 6.6475,
    center_lon: 80.1817,
  },
  {
    gn_division: "Nivithigala",
    ds_division: "Nivithigala",
    district: "Ratnapura",
    province: "Sabaragamuwa",
    adm4_pcode: "LK9127010",
    center_lat: 6.6256,
    center_lon: 80.4258,
  },
  {
    gn_division: "Eheliyagoda",
    ds_division: "Eheliyagoda",
    district: "Ratnapura",
    province: "Sabaragamuwa",
    adm4_pcode: "LK9103010",
    center_lat: 6.8478,
    center_lon: 80.2625,
  },
  {
    gn_division: "Ratnapura",
    ds_division: "Ratnapura",
    district: "Ratnapura",
    province: "Sabaragamuwa",
    adm4_pcode: "LK9118010",
    center_lat: 6.6828,
    center_lon: 80.3992,
  },
  {
    gn_division: "Ruwanwella",
    ds_division: "Ruwanwella",
    district: "Kegalle",
    province: "Sabaragamuwa",
    adm4_pcode: "LK9218010",
    center_lat: 7.0439,
    center_lon: 80.2528,
  },
  {
    gn_division: "Kegalle",
    ds_division: "Kegalle",
    district: "Kegalle",
    province: "Sabaragamuwa",
    adm4_pcode: "LK9209010",
    center_lat: 7.2513,
    center_lon: 80.3464,
  },
  {
    gn_division: "Deraniyagala",
    ds_division: "Deraniyagala",
    district: "Kegalle",
    province: "Sabaragamuwa",
    adm4_pcode: "LK9224010",
    center_lat: 6.9258,
    center_lon: 80.3378,
  },
  {
    gn_division: "Elpitiya",
    ds_division: "Elpitiya",
    district: "Galle",
    province: "Southern",
    adm4_pcode: "LK3112010",
    center_lat: 6.2903,
    center_lon: 80.1614,
  },
  {
    gn_division: "Bibile",
    ds_division: "Bibile",
    district: "Monaragala",
    province: "Uva",
    adm4_pcode: "LK8203010",
    center_lat: 7.1617,
    center_lon: 81.2219,
  },
];

export function searchOfflineVillages(query: string, limit = 8): GnCentroid[] {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  const clamped = Math.max(1, Math.min(10, limit));
  return OFFLINE_VILLAGE_CENTROIDS.filter(
    (v) =>
      v.gn_division.toLowerCase().includes(q) ||
      v.ds_division.toLowerCase().includes(q) ||
      v.district.toLowerCase().includes(q),
  ).slice(0, clamped);
}

export function computePaddedPixelOffset(
  paddingTopLeft: [number, number],
  paddingBottomRight: [number, number],
): { dx: number; dy: number } {
  return {
    dx: (paddingBottomRight[0] - paddingTopLeft[0]) / 2,
    dy: (paddingBottomRight[1] - paddingTopLeft[1]) / 2,
  };
}
