import type {
  CrossCheckStatus,
  DocumentIntakeResult,
  ExtractedField,
  LegalityTier,
} from "@/lib/api";

export const MAX_MULTI_PAPER_FILES = 4;

export const SL_ACRE_TO_HA = 0.40468564224;
export const SL_ROOD_TO_HA = 0.10117141056;
export const SL_PERCH_TO_HA = 0.002529285264;

export const RDD_PERMIT_REGEX = /^(\d{4})\/(\d+)\/(NP|RP)\/(\d+)\/(S|E)\/([A-Z]{2})\/(\d+)$/;

export function normalizeRddPermitCode(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().toUpperCase();
  if (!cleaned) return null;
  return RDD_PERMIT_REGEX.test(cleaned) ? cleaned : null;
}

export function isValidRddPermitCode(raw: string | null | undefined): boolean {
  return normalizeRddPermitCode(raw) !== null;
}

export function hasNonEmptyFieldValue(value: string | number | null | undefined): boolean {
  if (value === null || value === undefined) return false;
  return String(value).trim() !== "";
}

export function convertArpToHa(acres: number, roods: number, perches: number): number | null {
  if (
    !Number.isFinite(acres) ||
    !Number.isFinite(roods) ||
    !Number.isFinite(perches) ||
    acres < 0 ||
    roods < 0 ||
    perches < 0
  ) {
    return null;
  }
  if (acres === 0 && roods === 0 && perches === 0) {
    return null;
  }
  const total = acres * SL_ACRE_TO_HA + roods * SL_ROOD_TO_HA + perches * SL_PERCH_TO_HA;
  return Math.round(total * 1_000_000) / 1_000_000;
}

export function formatArpCompact(acres: number, roods: number, perches: number): string {
  if (
    !Number.isFinite(acres) ||
    !Number.isFinite(roods) ||
    !Number.isFinite(perches) ||
    acres < 0 ||
    roods < 0 ||
    perches < 0
  ) {
    return "";
  }
  if (acres === 0 && roods === 0 && perches === 0) {
    return "";
  }
  const fmtPart = (n: number) =>
    Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
  return `${fmtPart(acres)}A ${fmtPart(roods)}R ${fmtPart(perches)}P`;
}

export function parseNonNegativeNumber(raw: string | number | null | undefined): number {
  if (typeof raw === "number") {
    return Number.isFinite(raw) && raw >= 0 ? raw : 0;
  }
  if (typeof raw !== "string") return 0;
  const trimmed = raw.trim();
  if (!trimmed) return 0;
  const parsed = Number.parseFloat(trimmed);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

const CROSS_CHECK_PRIORITY: Record<CrossCheckStatus, number> = {
  matched: 1,
  fallback_used: 2,
  discrepancy: 3,
};

function mergeCrossCheckStatus(
  a: CrossCheckStatus | null | undefined,
  b: CrossCheckStatus | null | undefined,
): CrossCheckStatus | null {
  if (!a && !b) return null;
  if (!a) return b ?? null;
  if (!b) return a;
  return CROSS_CHECK_PRIORITY[b] >= CROSS_CHECK_PRIORITY[a] ? b : a;
}

function normalizePermitField(field: ExtractedField): ExtractedField {
  if (!hasNonEmptyFieldValue(field.value)) return field;
  const normalized = normalizeRddPermitCode(String(field.value));
  if (normalized) {
    return { ...field, value: normalized };
  }
  return field;
}

function parseFieldNumeric(field: ExtractedField | undefined): number | null {
  if (!field || !hasNonEmptyFieldValue(field.value)) return null;
  const n = Number(field.value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function hasDeedDetailsInIntake(intake: {
  fields: Record<string, ExtractedField>;
  deed_area_ha?: number | null;
  deed_arp_formatted?: string | null;
}): boolean {
  if (typeof intake.deed_area_ha === "number" && intake.deed_area_ha > 0) {
    return true;
  }
  if (hasNonEmptyFieldValue(intake.deed_arp_formatted)) {
    return true;
  }
  const a = parseFieldNumeric(intake.fields.acres) ?? 0;
  const r = parseFieldNumeric(intake.fields.roods) ?? 0;
  const p = parseFieldNumeric(intake.fields.perches) ?? 0;
  if (a > 0 || r > 0 || p > 0) {
    return true;
  }
  return (
    hasNonEmptyFieldValue(intake.fields.owner_name?.value) &&
    (hasNonEmptyFieldValue(intake.fields.district?.value) ||
      hasNonEmptyFieldValue(intake.fields.gn_division?.value))
  );
}

export function mergeDocumentIntakeResults(
  prev: DocumentIntakeResult | null,
  next: DocumentIntakeResult,
): DocumentIntakeResult {
  if (!prev) {
    const normalizedFields: Record<string, ExtractedField> = {};
    for (const [key, field] of Object.entries(next.fields || {})) {
      if (!field) continue;
      normalizedFields[key] =
        key === "permit_number" ? normalizePermitField(field) : { ...field };
    }
    const a = parseFieldNumeric(normalizedFields.acres);
    const r = parseFieldNumeric(normalizedFields.roods);
    const p = parseFieldNumeric(normalizedFields.perches);
    const hasArp = a !== null || r !== null || p !== null;
    const computedHa = hasArp ? convertArpToHa(a ?? 0, r ?? 0, p ?? 0) : null;
    const computedArp = hasArp ? formatArpCompact(a ?? 0, r ?? 0, p ?? 0) : "";

    return {
      ...next,
      fields: normalizedFields,
      low_confidence_fields: [...(next.low_confidence_fields || [])],
      deed_area_ha: computedHa ?? next.deed_area_ha ?? null,
      deed_arp_formatted: computedArp || next.deed_arp_formatted || null,
      cross_check_mismatches: [...(next.cross_check_mismatches || [])],
    };
  }

  const mergedFields: Record<string, ExtractedField> = {};
  for (const [key, field] of Object.entries(prev.fields || {})) {
    if (field) {
      mergedFields[key] =
        key === "permit_number" ? normalizePermitField(field) : { ...field };
    }
  }

  const nextLowConfSet = new Set(next.low_confidence_fields || []);

  for (const [key, rawNextField] of Object.entries(next.fields || {})) {
    if (!rawNextField || !hasNonEmptyFieldValue(rawNextField.value)) {
      continue;
    }
    const nextField =
      key === "permit_number" ? normalizePermitField(rawNextField) : { ...rawNextField };
    const prevField = mergedFields[key];

    if (key === "permit_number") {
      const prevHasValid =
        prevField &&
        hasNonEmptyFieldValue(prevField.value) &&
        isValidRddPermitCode(String(prevField.value));
      const nextHasValid =
        hasNonEmptyFieldValue(nextField.value) &&
        isValidRddPermitCode(String(nextField.value));

      if (prevHasValid && !nextHasValid) {
        continue;
      }
      if (nextHasValid) {
        if (
          !prevHasValid ||
          (prevField?.needs_review && !nextField.needs_review) ||
          (prevField?.needs_review &&
            nextField.needs_review &&
            nextField.confidence > prevField.confidence)
        ) {
          mergedFields[key] = nextField;
        }
        continue;
      }
    }

    if (!prevField || !hasNonEmptyFieldValue(prevField.value)) {
      mergedFields[key] = nextField;
    } else if (prevField.needs_review && !nextField.needs_review) {
      mergedFields[key] = nextField;
    } else if (
      prevField.needs_review &&
      nextField.needs_review &&
      nextField.confidence > prevField.confidence
    ) {
      mergedFields[key] = nextField;
    }
  }

  const a = parseFieldNumeric(mergedFields.acres);
  const r = parseFieldNumeric(mergedFields.roods);
  const p = parseFieldNumeric(mergedFields.perches);
  const hasArp = a !== null || r !== null || p !== null;
  const computedHa = hasArp ? convertArpToHa(a ?? 0, r ?? 0, p ?? 0) : null;
  const computedArp = hasArp ? formatArpCompact(a ?? 0, r ?? 0, p ?? 0) : "";

  const deedAreaHa = computedHa ?? prev.deed_area_ha ?? next.deed_area_ha ?? null;
  const deedArpFormatted =
    computedArp || prev.deed_arp_formatted || next.deed_arp_formatted || null;

  const mergedCrossCheckStatus = mergeCrossCheckStatus(
    prev.cross_check_status,
    next.cross_check_status,
  );
  const discrepancySet = new Set<string>();
  if (prev.cross_check_status === "discrepancy") {
    for (const k of prev.cross_check_mismatches || []) {
      if (k && k.trim()) discrepancySet.add(k.trim());
    }
  }
  if (next.cross_check_status === "discrepancy") {
    for (const k of next.cross_check_mismatches || []) {
      if (k && k.trim()) discrepancySet.add(k.trim());
    }
  }
  const mergedCrossCheckMismatches = Array.from(discrepancySet);

  const lowConfSet = new Set<string>(prev.degraded ? [] : prev.low_confidence_fields || []);
  if (!next.degraded) {
    for (const [key, nextField] of Object.entries(next.fields || {})) {
      if (
        nextField &&
        hasNonEmptyFieldValue(nextField.value) &&
        !nextField.needs_review &&
        !nextLowConfSet.has(key) &&
        !discrepancySet.has(key)
      ) {
        if (
          key === "permit_number" &&
          !isValidRddPermitCode(String(nextField.value))
        ) {
          continue;
        }
        lowConfSet.delete(key);
      }
    }
    for (const key of next.low_confidence_fields || []) {
      if (
        discrepancySet.has(key) ||
        !hasNonEmptyFieldValue(mergedFields[key]?.value) ||
        mergedFields[key]?.needs_review
      ) {
        lowConfSet.add(key);
      }
    }
  }
  for (const key of discrepancySet) {
    lowConfSet.add(key);
  }

  const hasValidPermit = isValidRddPermitCode(
    String(mergedFields.permit_number?.value ?? ""),
  );
  const hasDeedDetails = hasDeedDetailsInIntake({
    fields: mergedFields,
    deed_area_ha: deedAreaHa,
    deed_arp_formatted: deedArpFormatted,
  });

  let legalityTier: LegalityTier;
  if (hasDeedDetails && hasValidPermit) {
    legalityTier = 1;
  } else if (!prev.degraded && !next.degraded) {
    const minTier = Math.min(prev.legality_tier, next.legality_tier);
    if (minTier === 1 && hasValidPermit) {
      legalityTier = 1;
    } else if (minTier <= 2 || hasDeedDetails || hasValidPermit) {
      legalityTier = 2;
    } else {
      legalityTier = 3;
    }
  } else if (prev.degraded) {
    legalityTier = next.legality_tier;
  } else {
    legalityTier = prev.legality_tier;
  }

  const combinedDegraded = prev.degraded && next.degraded;

  return {
    fields: mergedFields,
    low_confidence_fields: Array.from(lowConfSet),
    legality_tier: legalityTier,
    detected_language: prev.degraded ? next.detected_language : prev.detected_language || next.detected_language,
    badge_text: !combinedDegraded
      ? prev.degraded
        ? next.badge_text
        : prev.badge_text || next.badge_text
      : next.badge_text,
    deed_arp_formatted: deedArpFormatted,
    deed_area_ha: deedAreaHa,
    gn_centroid: prev.gn_centroid ?? next.gn_centroid ?? null,
    degraded: combinedDegraded,
    degraded_reason: combinedDegraded ? next.degraded_reason || prev.degraded_reason : null,
    model_used: next.model_used || prev.model_used,
    latency_ms: (prev.latency_ms || 0) + (next.latency_ms || 0),
    cross_check_status: mergedCrossCheckStatus,
    cross_check_mismatches: mergedCrossCheckMismatches,
    cross_check_note: next.cross_check_note ?? prev.cross_check_note ?? null,
  };
}
