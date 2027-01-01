import type { CrossCheckStatus, GeoJsonGeometry } from "./api";

export const RDD_PERMIT_REGEX = /^(\d{4})\/(\d+)\/(NP|RP)\/(\d+)\/(S|E)\/([A-Z]{2})\/(\d+)$/;

const FORBIDDEN_ADD_PLOT_KEYS = new Set([
  "geometry",
  "geojson",
  "coordinates",
  "lat",
  "lon",
  "latitude",
  "longitude",
  "verdict",
  "verdict_rule_id",
  "officer_override",
  "status",
  "signed_by_name",
  "signed_at",
  "dossier_sha256",
]);

export function normalizeRddPermitCode(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().toUpperCase();
  if (!cleaned) return null;
  return RDD_PERMIT_REGEX.test(cleaned) ? cleaned : null;
}

export function isValidRddPermitCode(raw: string | null | undefined): boolean {
  return normalizeRddPermitCode(raw) !== null;
}

export interface AddPlotDraftState {
  haInput: string;
  ownerName: string;
  plotRef: string;
  legalityTier: "" | "1" | "2" | "3";
  permitCode: string;
  district: string;
  gnDivision: string;
  allocatedKg: string;
  villageQuery: string;
  acres: string;
  roods: string;
  perches: string;
  deedArp: string;
  filledFields: string[];
  lowConfidenceFields: string[];
  filledBadgeText: string | null;
  locationMismatchWarning: string | null;
  crossCheckStatus: CrossCheckStatus | null;
  crossCheckMismatches: string[];
}

export const EMPTY_ADD_PLOT_DRAFT: AddPlotDraftState = {
  haInput: "",
  ownerName: "",
  plotRef: "",
  legalityTier: "",
  permitCode: "",
  district: "",
  gnDivision: "",
  allocatedKg: "",
  villageQuery: "",
  acres: "",
  roods: "",
  perches: "",
  deedArp: "",
  filledFields: [],
  lowConfidenceFields: [],
  filledBadgeText: null,
  locationMismatchWarning: null,
  crossCheckStatus: null,
  crossCheckMismatches: [],
};

export function hasAnyAddPlotDraftFields(draft: AddPlotDraftState): boolean {
  return Boolean(
    draft.ownerName.trim() ||
      draft.haInput.trim() ||
      draft.plotRef.trim() ||
      draft.legalityTier ||
      draft.permitCode.trim() ||
      draft.district.trim() ||
      draft.gnDivision.trim() ||
      draft.deedArp.trim() ||
      draft.allocatedKg.trim(),
  );
}

function asPositiveNumber(value: unknown): number | null {
  if (typeof value === "boolean" || value === null || value === undefined || value === "") {
    return null;
  }
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return null;
  return num;
}

function asNonNegativeString(value: unknown): string | null {
  if (typeof value === "boolean" || value === null || value === undefined || value === "") {
    return null;
  }
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return null;
  return Number.isInteger(num) ? String(num) : String(num);
}

export function applyFillAddPlotAction(
  prev: AddPlotDraftState,
  payload: Record<string, unknown>,
): AddPlotDraftState {
  const next: AddPlotDraftState = {
    ...prev,
    filledFields: [...prev.filledFields],
    lowConfidenceFields: [...prev.lowConfidenceFields],
  };

  const filledSet = new Set(prev.filledFields);
  const rawFields =
    payload.fields && typeof payload.fields === "object"
      ? (payload.fields as Record<string, unknown>)
      : {};

  let updatedAny = false;
  for (const [rawKey, value] of Object.entries(rawFields)) {
    const key = rawKey.trim().toLowerCase();
    if (FORBIDDEN_ADD_PLOT_KEYS.has(key) || value === null || value === undefined) {
      continue;
    }

    if (key === "owner_name" && typeof value === "string" && value.trim()) {
      next.ownerName = value.trim();
      filledSet.add("owner_name");
      updatedAny = true;
    } else if (key === "plot_ref" && typeof value === "string" && value.trim()) {
      next.plotRef = value.trim();
      filledSet.add("plot_ref");
      updatedAny = true;
    } else if (key === "district" && typeof value === "string" && value.trim()) {
      next.district = value.trim();
      filledSet.add("district");
      updatedAny = true;
    } else if (key === "gn_division" && typeof value === "string" && value.trim()) {
      next.gnDivision = value.trim();
      filledSet.add("gn_division");
      updatedAny = true;
    } else if (key === "permit_code" || key === "permit_number") {
      const normalized = normalizeRddPermitCode(typeof value === "string" ? value : String(value));
      if (normalized) {
        next.permitCode = normalized;
        filledSet.add("permit_code");
        updatedAny = true;
      }
    } else if (key === "declared_area_ha") {
      const ha = asPositiveNumber(value);
      if (ha !== null) {
        next.haInput = ha.toFixed(2);
        filledSet.add("declared_area_ha");
        updatedAny = true;
      }
    } else if (key === "deed_area_ha") {
      const ha = asPositiveNumber(value);
      if (ha !== null && !rawFields.declared_area_ha) {
        next.haInput = ha.toFixed(2);
        filledSet.add("declared_area_ha");
        updatedAny = true;
      }
    } else if (key === "acres") {
      const a = asNonNegativeString(value);
      if (a !== null) {
        next.acres = a;
        filledSet.add("acres");
        updatedAny = true;
      }
    } else if (key === "roods") {
      const r = asNonNegativeString(value);
      if (r !== null) {
        next.roods = r;
        filledSet.add("roods");
        updatedAny = true;
      }
    } else if (key === "perches") {
      const p = asNonNegativeString(value);
      if (p !== null) {
        next.perches = p;
        filledSet.add("perches");
        updatedAny = true;
      }
    } else if (key === "deed_arp" && typeof value === "string" && value.trim()) {
      next.deedArp = value.trim();
      filledSet.add("deed_arp");
      updatedAny = true;
    } else if (key === "legality_tier") {
      const tierStr = String(value).trim();
      if (tierStr === "1" || tierStr === "2" || tierStr === "3") {
        next.legalityTier = tierStr;
        filledSet.add("legality_tier");
        updatedAny = true;
      }
    }
  }

  if ((next.gnDivision || next.district) && (filledSet.has("gn_division") || filledSet.has("district"))) {
    const parts = [next.gnDivision, next.district].filter((s) => s.trim().length > 0);
    if (parts.length > 0 && updatedAny) {
      next.villageQuery = parts.join(", ");
    }
  }

  next.filledFields = Array.from(filledSet);

  if (Array.isArray(payload.low_confidence_fields)) {
    const normalizedLow = new Set<string>();
    for (const rawItem of payload.low_confidence_fields) {
      const k = String(rawItem || "").trim();
      if (!k) continue;
      normalizedLow.add(k === "permit_number" ? "permit_code" : k);
    }
    next.lowConfidenceFields = Array.from(normalizedLow);
  }

  if (typeof payload.badge_text === "string" && payload.badge_text.trim()) {
    next.filledBadgeText = payload.badge_text.trim();
  }

  if ("location_mismatch_warning" in payload) {
    next.locationMismatchWarning =
      typeof payload.location_mismatch_warning === "string" && payload.location_mismatch_warning.trim()
        ? payload.location_mismatch_warning.trim()
        : null;
  }

  if ("cross_check_status" in payload) {
    const rawCc = payload.cross_check_status;
    if (rawCc === "matched" || rawCc === "discrepancy" || rawCc === "fallback_used") {
      next.crossCheckStatus = rawCc;
      next.crossCheckMismatches = Array.isArray(payload.cross_check_mismatches)
        ? payload.cross_check_mismatches
            .map((k) => String(k || "").trim())
            .filter(Boolean)
        : [];
    } else if (rawCc === null) {
      next.crossCheckStatus = null;
      next.crossCheckMismatches = [];
    }
  }

  return next;
}

export function buildWatchAddPlotScreenContext(params: {
  addPlotOpen: boolean;
  addPlotWay: "gps" | "pin" | "draw" | "file";
  draft: AddPlotDraftState;
  draftGeometry: GeoJsonGeometry | null;
}): {
  add_plot_open: boolean;
  add_plot_way: "gps" | "pin" | "draw" | "file";
  add_plot_form: Record<string, unknown>;
  geometry?: GeoJsonGeometry;
  geometry_type?: string;
} {
  const { addPlotOpen, addPlotWay, draft, draftGeometry } = params;
  const parsedHa = Number.parseFloat(draft.haInput);
  const validPermit = normalizeRddPermitCode(draft.permitCode);
  const tierNum =
    draft.legalityTier === "1" || draft.legalityTier === "2" || draft.legalityTier === "3"
      ? Number.parseInt(draft.legalityTier, 10)
      : null;

  const form: Record<string, unknown> = {
    owner_name: draft.ownerName.trim() || null,
    declared_area_ha: Number.isFinite(parsedHa) && parsedHa > 0 ? Math.round(parsedHa * 10000) / 10000 : null,
    plot_ref: draft.plotRef.trim() || null,
    legality_tier: tierNum,
    permit_code: validPermit,
    district: draft.district.trim() || null,
    gn_division: draft.gnDivision.trim() || null,
    acres: draft.acres ? Number(draft.acres) : null,
    roods: draft.roods ? Number(draft.roods) : null,
    perches: draft.perches ? Number(draft.perches) : null,
    deed_arp: draft.deedArp.trim() || null,
    low_confidence_fields: draft.lowConfidenceFields,
  };

  const out: {
    add_plot_open: boolean;
    add_plot_way: "gps" | "pin" | "draw" | "file";
    add_plot_form: Record<string, unknown>;
    geometry?: GeoJsonGeometry;
    geometry_type?: string;
  } = {
    add_plot_open: addPlotOpen,
    add_plot_way: addPlotWay,
    add_plot_form: form,
  };

  if (addPlotOpen && draftGeometry) {
    out.geometry = draftGeometry;
    out.geometry_type = draftGeometry.type;
  }

  return out;
}
