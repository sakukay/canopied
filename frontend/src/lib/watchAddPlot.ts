import type { CrossCheckStatus, DocumentIntakeResult, GeoJsonGeometry } from "./api";
import {
  convertArpToHa,
  formatArpCompact,
  hasDeedDetailsInIntake,
  hasNonEmptyFieldValue,
  isValidRddPermitCode,
  normalizeRddPermitCode,
  parseNonNegativeNumber,
  RDD_PERMIT_REGEX,
} from "./intakeMerge";

export { isValidRddPermitCode, normalizeRddPermitCode, RDD_PERMIT_REGEX };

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

export function parseValidReplantingYear(raw: unknown): number | null {
  if (typeof raw === "boolean" || raw === null || raw === undefined || raw === "") {
    return null;
  }
  const num = typeof raw === "number" ? raw : Number.parseInt(String(raw).trim(), 10);
  if (!Number.isFinite(num)) return null;
  const year = Math.round(num);
  if (year < 1950 || year > 2100) return null;
  return year;
}

export interface AddPlotDraftState {
  haInput: string;
  ownerName: string;
  plotRef: string;
  legalityTier: "" | "1" | "2" | "3";
  permitCode: string;
  replantingYear: string;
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
  replantingYear: "",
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
      draft.replantingYear.trim() ||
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

const CROSS_CHECK_PRIORITY: Record<CrossCheckStatus, number> = {
  matched: 1,
  fallback_used: 2,
  discrepancy: 3,
};

function mergeCrossCheckStatus(
  prev: CrossCheckStatus | null,
  incoming: CrossCheckStatus | null | undefined,
): CrossCheckStatus | null {
  if (!prev && !incoming) return null;
  if (!prev) return incoming ?? null;
  if (!incoming) return prev;
  return CROSS_CHECK_PRIORITY[incoming] >= CROSS_CHECK_PRIORITY[prev] ? incoming : prev;
}

export function applyArpInputsToAddPlotDraft(
  prev: AddPlotDraftState,
  patch: Partial<{ acres: string; roods: string; perches: string }>,
): AddPlotDraftState {
  const nextAcres = patch.acres !== undefined ? patch.acres : prev.acres;
  const nextRoods = patch.roods !== undefined ? patch.roods : prev.roods;
  const nextPerches = patch.perches !== undefined ? patch.perches : prev.perches;

  const a = parseNonNegativeNumber(nextAcres);
  const r = parseNonNegativeNumber(nextRoods);
  const p = parseNonNegativeNumber(nextPerches);
  const ha = convertArpToHa(a, r, p);

  const arpReviewKeys = new Set(["declared_area_ha", "acres", "roods", "perches"]);
  const nextLow =
    ha !== null
      ? prev.lowConfidenceFields.filter((k) => !arpReviewKeys.has(k))
      : prev.lowConfidenceFields;

  return {
    ...prev,
    acres: nextAcres,
    roods: nextRoods,
    perches: nextPerches,
    deedArp: ha !== null ? formatArpCompact(a, r, p) : "",
    haInput: ha !== null ? ha.toFixed(2) : prev.haInput,
    lowConfidenceFields: nextLow,
  };
}

export function applyDocumentIntakeToAddPlotDraft(
  prev: AddPlotDraftState,
  intake: DocumentIntakeResult,
): AddPlotDraftState {
  const next: AddPlotDraftState = {
    ...prev,
    filledFields: [...prev.filledFields],
    lowConfidenceFields: [...prev.lowConfidenceFields],
    crossCheckMismatches: [...prev.crossCheckMismatches],
  };
  const filledSet = new Set(prev.filledFields);
  const fields = intake.fields || {};

  const shouldApply = (
    key: string,
    currentVal: string,
    incomingNeedsReview: boolean,
  ): boolean => {
    if (!currentVal.trim()) return true;
    if (!filledSet.has(key)) return false;
    return prev.lowConfidenceFields.includes(key) && !incomingNeedsReview;
  };

  let locationUpdated = false;

  if (fields.owner_name && hasNonEmptyFieldValue(fields.owner_name.value)) {
    if (shouldApply("owner_name", next.ownerName, Boolean(fields.owner_name.needs_review))) {
      next.ownerName = String(fields.owner_name.value).trim();
      filledSet.add("owner_name");
    }
  }

  let arpUpdated = false;
  if (fields.acres && hasNonEmptyFieldValue(fields.acres.value)) {
    const aStr = asNonNegativeString(fields.acres.value);
    if (aStr !== null && shouldApply("acres", next.acres, Boolean(fields.acres.needs_review))) {
      next.acres = aStr;
      filledSet.add("acres");
      arpUpdated = true;
    }
  }
  if (fields.roods && hasNonEmptyFieldValue(fields.roods.value)) {
    const rStr = asNonNegativeString(fields.roods.value);
    if (rStr !== null && shouldApply("roods", next.roods, Boolean(fields.roods.needs_review))) {
      next.roods = rStr;
      filledSet.add("roods");
      arpUpdated = true;
    }
  }
  if (fields.perches && hasNonEmptyFieldValue(fields.perches.value)) {
    const pStr = asNonNegativeString(fields.perches.value);
    if (
      pStr !== null &&
      shouldApply("perches", next.perches, Boolean(fields.perches.needs_review))
    ) {
      next.perches = pStr;
      filledSet.add("perches");
      arpUpdated = true;
    }
  }

  const mergedA = parseNonNegativeNumber(next.acres);
  const mergedR = parseNonNegativeNumber(next.roods);
  const mergedP = parseNonNegativeNumber(next.perches);
  const computedHa = convertArpToHa(mergedA, mergedR, mergedP);
  if (computedHa !== null && (arpUpdated || !next.haInput.trim())) {
    next.deedArp = formatArpCompact(mergedA, mergedR, mergedP);
    next.haInput = computedHa.toFixed(2);
    filledSet.add("declared_area_ha");
    filledSet.add("deed_arp");
  } else {
    if (
      hasNonEmptyFieldValue(intake.deed_arp_formatted) &&
      !next.deedArp.trim()
    ) {
      next.deedArp = String(intake.deed_arp_formatted).trim();
      filledSet.add("deed_arp");
    }
    if (
      typeof intake.deed_area_ha === "number" &&
      intake.deed_area_ha > 0 &&
      !next.haInput.trim()
    ) {
      next.haInput = intake.deed_area_ha.toFixed(2);
      filledSet.add("declared_area_ha");
    }
  }

  if (fields.district && hasNonEmptyFieldValue(fields.district.value)) {
    if (shouldApply("district", next.district, Boolean(fields.district.needs_review))) {
      next.district = String(fields.district.value).trim();
      filledSet.add("district");
      locationUpdated = true;
    }
  }

  if (fields.gn_division && hasNonEmptyFieldValue(fields.gn_division.value)) {
    if (shouldApply("gn_division", next.gnDivision, Boolean(fields.gn_division.needs_review))) {
      next.gnDivision = String(fields.gn_division.value).trim();
      filledSet.add("gn_division");
      locationUpdated = true;
    }
  }

  if (locationUpdated) {
    const parts = [next.gnDivision, next.district].filter((s) => s.trim().length > 0);
    if (parts.length > 0) {
      next.villageQuery = parts.join(", ");
    }
  }

  if (fields.permit_number && hasNonEmptyFieldValue(fields.permit_number.value)) {
    const normalized = normalizeRddPermitCode(String(fields.permit_number.value));
    if (
      normalized &&
      (!isValidRddPermitCode(next.permitCode) ||
        shouldApply("permit_code", next.permitCode, Boolean(fields.permit_number.needs_review)))
    ) {
      next.permitCode = normalized;
      filledSet.add("permit_code");
    }
  }

  if (fields.replanting_year && hasNonEmptyFieldValue(fields.replanting_year.value)) {
    const year = parseValidReplantingYear(fields.replanting_year.value);
    if (
      year !== null &&
      shouldApply(
        "replanting_year",
        next.replantingYear,
        Boolean(fields.replanting_year.needs_review),
      )
    ) {
      next.replantingYear = String(year);
      filledSet.add("replanting_year");
    }
  }

  next.filledFields = Array.from(filledSet);

  const mergedStatus = mergeCrossCheckStatus(prev.crossCheckStatus, intake.cross_check_status);
  next.crossCheckStatus = mergedStatus;

  const discrepancySet = new Set<string>();
  if (prev.crossCheckStatus === "discrepancy") {
    for (const k of prev.crossCheckMismatches) {
      const norm = k === "permit_number" ? "permit_code" : k.trim();
      if (norm) discrepancySet.add(norm);
    }
  }
  if (intake.cross_check_status === "discrepancy") {
    for (const k of intake.cross_check_mismatches || []) {
      const norm = k === "permit_number" ? "permit_code" : k.trim();
      if (norm) discrepancySet.add(norm);
    }
  }
  next.crossCheckMismatches = Array.from(discrepancySet);

  if (!intake.degraded) {
    const normalizeLowKey = (raw: string) => {
      const k = raw.trim();
      return k === "permit_number" ? "permit_code" : k;
    };
    const incomingLow = new Set(
      (intake.low_confidence_fields || []).map(normalizeLowKey).filter(Boolean),
    );
    const lowSet = new Set(prev.lowConfidenceFields.map(normalizeLowKey).filter(Boolean));
    for (const [rawKey, field] of Object.entries(fields)) {
      const normKey = normalizeLowKey(rawKey);
      if (
        field &&
        hasNonEmptyFieldValue(field.value) &&
        !field.needs_review &&
        !incomingLow.has(normKey) &&
        !discrepancySet.has(normKey)
      ) {
        if (
          normKey === "permit_code" &&
          !isValidRddPermitCode(String(field.value))
        ) {
          continue;
        }
        lowSet.delete(normKey);
      }
    }
    for (const key of incomingLow) {
      lowSet.add(key);
    }
    for (const key of discrepancySet) {
      lowSet.add(key);
    }
    next.lowConfidenceFields = Array.from(lowSet);
  }

  const hasValidPermit = isValidRddPermitCode(next.permitCode);
  const hasDeed = Boolean(
    next.deedArp.trim() ||
      parseNonNegativeNumber(next.acres) > 0 ||
      parseNonNegativeNumber(next.roods) > 0 ||
      parseNonNegativeNumber(next.perches) > 0 ||
      hasDeedDetailsInIntake(intake),
  );
  if (hasDeed && hasValidPermit) {
    next.legalityTier = "1";
    filledSet.add("legality_tier");
  } else if (hasDeed || hasValidPermit) {
    next.legalityTier = "2";
    filledSet.add("legality_tier");
  } else if (!prev.legalityTier && !intake.degraded) {
    next.legalityTier = intake.legality_tier === 1 ? "2" : String(intake.legality_tier) as "2" | "3";
  }
  next.filledFields = Array.from(filledSet);

  if (!intake.degraded) {
    next.filledBadgeText = intake.badge_text?.trim() || "Filled from paper. Please check.";
  }

  return next;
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
    } else if (key === "replanting_year") {
      const year = parseValidReplantingYear(value);
      if (year !== null) {
        next.replantingYear = String(year);
        filledSet.add("replanting_year");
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
  const validReplantingYear = parseValidReplantingYear(draft.replantingYear);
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
    replanting_year: validReplantingYear,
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
