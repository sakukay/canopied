"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowUUpLeft,
  CaretDown,
  CheckCircle,
  Crosshair,
  FileArrowUp,
  HandPointing,
  MagnifyingGlass,
  MapPin,
  Polygon,
  ShieldCheck,
  Sparkle,
  User,
  WarningCircle,
} from "@phosphor-icons/react";
import DeedUploadCard, { type DeedUploadHandle } from "@/components/check/DeedUploadCard";
import { IconButton } from "@/components/kit/Button";
import { Chip } from "@/components/kit/Chip";
import { useToast } from "@/components/kit/ToastProvider";
import type { WatchDraftMode } from "@/components/watch/WatchForestMap";
import {
  searchGnDivisions,
  type DocumentIntakeResult,
  type GeoJsonGeometry,
  type GnCentroid,
  type LegalityTier,
} from "@/lib/api";
import {
  buildPointGeometry,
  getGeometryCenter,
  parseUploadedMapFile,
  searchOfflineVillages,
} from "@/lib/geo";
import { getMessages } from "@/lib/i18n";
import { parseNonNegativeNumber } from "@/lib/intakeMerge";
import type { SinglePlotRelayInput } from "@/lib/batchUpload";
import {
  applyArpInputsToAddPlotDraft,
  applyDocumentIntakeToAddPlotDraft,
  isValidRddPermitCode,
  normalizeRddPermitCode,
  parseValidReplantingYear,
  type AddPlotDraftState,
} from "@/lib/watchAddPlot";

interface AddPlotPanelProps {
  groupName: string;
  addedCount: number;
  way: "gps" | "pin" | "draw" | "file";
  draft: AddPlotDraftState;
  draftGeometry: GeoJsonGeometry | null;
  draftVertexCount: number;
  draftEstimatedHa: number | null;
  saving: boolean;
  isOffline?: boolean;
  onDraftChange: (updater: (prev: AddPlotDraftState) => AddPlotDraftState) => void;
  onResetDraft: () => void;
  onWayChange: (way: "gps" | "pin" | "draw" | "file") => void;
  onDraftGeometrySet: (geom: GeoJsonGeometry | null, mode?: WatchDraftMode) => void;
  onUndoVertex: () => void;
  onFlyToLatLon: (lat: number, lon: number, zoom?: number) => void;
  onBack: () => void;
  onSave: (
    plotInput: SinglePlotRelayInput,
    addAnother: boolean,
  ) => Promise<boolean>;
}

export default function AddPlotPanel({
  groupName,
  addedCount,
  way,
  draft,
  draftGeometry,
  draftVertexCount,
  draftEstimatedHa,
  saving,
  isOffline = false,
  onDraftChange,
  onResetDraft,
  onWayChange,
  onDraftGeometrySet,
  onUndoVertex,
  onFlyToLatLon,
  onBack,
  onSave,
}: AddPlotPanelProps) {
  const { showToast } = useToast();
  const checkMessages = getMessages("en").check;
  const [villageResults, setVillageResults] = useState<GnCentroid[]>([]);
  const [villageOpen, setVillageOpen] = useState(false);
  const [arpOpen, setArpOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  const [locError, setLocError] = useState(false);
  const [haError, setHaError] = useState(false);
  const [ownerError, setOwnerError] = useState(false);
  const [permitError, setPermitError] = useState(false);
  const [replantingYearError, setReplantingYearError] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const geoFileInputRef = useRef<HTMLInputElement | null>(null);
  const deedUploadRef = useRef<DeedUploadHandle | null>(null);
  const villageUserTypedRef = useRef(false);

  const hasArpValues = Boolean(
    draft.acres.trim() || draft.roods.trim() || draft.perches.trim(),
  );
  const hasOptionalSynced = Boolean(
    draft.plotRef.trim() ||
      draft.legalityTier ||
      draft.permitCode.trim() ||
      draft.replantingYear.trim() ||
      draft.district.trim() ||
      draft.gnDivision.trim(),
  );

  useEffect(() => {
    if (hasArpValues) {
      setArpOpen(true);
    }
  }, [hasArpValues]);

  useEffect(() => {
    if (hasOptionalSynced) {
      setMoreOpen(true);
    }
  }, [hasOptionalSynced]);

  useEffect(() => {
    if (draftEstimatedHa !== null && Number.isFinite(draftEstimatedHa)) {
      onDraftChange((prev) => ({
        ...prev,
        haInput: draftEstimatedHa.toFixed(2),
      }));
      setHaError(false);
    }
  }, [draftEstimatedHa, onDraftChange]);

  useEffect(() => {
    if (draftGeometry) {
      setLocError(false);
    }
  }, [draftGeometry]);

  useEffect(() => {
    if (!villageUserTypedRef.current) {
      setVillageOpen(false);
      return;
    }
    const trimmed = draft.villageQuery.trim();
    if (trimmed.length < 2) {
      setVillageResults([]);
      setVillageOpen(false);
      return;
    }
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const rows = await searchGnDivisions(trimmed, null, 6, ctrl.signal);
          if (!ctrl.signal.aborted) {
            setVillageResults(rows);
            setVillageOpen(true);
          }
        } catch {
          if (!ctrl.signal.aborted) {
            setVillageResults(searchOfflineVillages(trimmed, 6));
            setVillageOpen(true);
          }
        }
      })();
    }, 240);
    return () => {
      ctrl.abort();
      window.clearTimeout(timer);
    };
  }, [draft.villageQuery]);

  const parsedHa = Number.parseFloat(draft.haInput);
  const isPolygon = draftGeometry !== null && draftGeometry.type !== "Point";
  const overPinCap =
    !isPolygon &&
    way !== "draw" &&
    Number.isFinite(parsedHa) &&
    parsedHa > 4.0;

  const lowConfSet = new Set(draft.lowConfidenceFields);
  const needsReview = (fieldKey: string) => lowConfSet.has(fieldKey);

  function updateField<K extends keyof AddPlotDraftState>(
    key: K,
    value: AddPlotDraftState[K],
    reviewKeys: string[] = [],
  ) {
    onDraftChange((prev) => {
      const nextLow =
        reviewKeys.length > 0
          ? prev.lowConfidenceFields.filter((f) => !reviewKeys.includes(f))
          : prev.lowConfidenceFields;
      return {
        ...prev,
        [key]: value,
        lowConfidenceFields: nextLow,
      };
    });
  }

  function handleIntakeComplete(result: DocumentIntakeResult) {
    onDraftChange((prev) => applyDocumentIntakeToAddPlotDraft(prev, result));

    const fields = result.fields || {};
    if (fields.owner_name?.value) setOwnerError(false);
    if (
      (typeof result.deed_area_ha === "number" && result.deed_area_ha > 0) ||
      fields.acres?.value ||
      fields.roods?.value ||
      fields.perches?.value
    ) {
      setHaError(false);
    }
    if (fields.permit_number?.value) {
      if (isValidRddPermitCode(String(fields.permit_number.value))) {
        setPermitError(false);
      }
      setMoreOpen(true);
    }
    if (fields.replanting_year?.value) {
      setReplantingYearError(false);
      setMoreOpen(true);
    }
    if (fields.district?.value || fields.gn_division?.value) {
      setMoreOpen(true);
    }
    if (result.gn_centroid && !draftGeometry) {
      onFlyToLatLon(result.gn_centroid.center_lat, result.gn_centroid.center_lon, 14);
    }
  }

  function resetFields() {
    villageUserTypedRef.current = false;
    deedUploadRef.current?.reset();
    onResetDraft();
    setVillageResults([]);
    setVillageOpen(false);
    setArpOpen(false);
    setMoreOpen(false);
    setLocError(false);
    setHaError(false);
    setOwnerError(false);
    setPermitError(false);
    setReplantingYearError(false);
    setSubmitError(null);
  }

  function handleUseGps() {
    onWayChange("gps");
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      const fallback = buildPointGeometry(80.12, 6.58);
      onDraftGeometrySet(fallback, "pin");
      onFlyToLatLon(6.58, 80.12, 15);
      showToast("GPS unavailable. Placed pin at default Sri Lanka point.", "warning");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude } = pos.coords;
        onDraftGeometrySet(buildPointGeometry(longitude, latitude), "pin");
        onFlyToLatLon(latitude, longitude, 16);
        showToast("Using your location", "check-circle");
      },
      () => {
        showToast("Location permission denied. Drop a pin or search a village instead.", "warning");
        onWayChange("pin");
      },
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  }

  async function handleFarmerMapFile(file: File) {
    try {
      const parsed = await parseUploadedMapFile(file);
      onWayChange("file");
      onDraftGeometrySet(parsed.geometry, "preview");
      onFlyToLatLon(parsed.center.lat, parsed.center.lon, 15);
      if (parsed.declaredAreaHa) {
        updateField("haInput", parsed.declaredAreaHa.toFixed(2), ["declared_area_ha"]);
        setHaError(false);
      }
      setLocError(false);
      showToast(`Read ${file.name}`, "check-circle");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not read map file.", "warning");
    }
  }

  async function handleSaveClick(addAnother: boolean) {
    setSubmitError(null);
    let ok = true;
    if (!draftGeometry || (way === "draw" && draftGeometry.type === "Point")) {
      setLocError(true);
      ok = false;
    }
    if (!Number.isFinite(parsedHa) || parsedHa <= 0) {
      setHaError(true);
      ok = false;
    } else if (overPinCap) {
      setHaError(true);
      ok = false;
    }
    const cleanOwner = draft.ownerName.trim();
    if (!cleanOwner) {
      setOwnerError(true);
      ok = false;
    }
    const rawPermit = draft.permitCode.trim();
    let validatedPermit: string | undefined;
    if (rawPermit) {
      if (!isValidRddPermitCode(rawPermit)) {
        setPermitError(true);
        setMoreOpen(true);
        ok = false;
      } else {
        validatedPermit = normalizeRddPermitCode(rawPermit) ?? undefined;
        setPermitError(false);
      }
    } else {
      setPermitError(false);
    }

    const rawYear = draft.replantingYear.trim();
    let validatedReplantingYear: number | null = null;
    if (rawYear) {
      const parsedYear = parseValidReplantingYear(rawYear);
      if (parsedYear === null) {
        setReplantingYearError(true);
        setMoreOpen(true);
        ok = false;
      } else {
        validatedReplantingYear = parsedYear;
        setReplantingYearError(false);
      }
    } else {
      setReplantingYearError(false);
    }

    if (!ok || !draftGeometry) return;

    const kgNum = Number.parseFloat(draft.allocatedKg);
    const tierNum = draft.legalityTier
      ? (Number.parseInt(draft.legalityTier, 10) as LegalityTier)
      : undefined;

    const acresNum = draft.acres.trim() ? parseNonNegativeNumber(draft.acres) : null;
    const roodsNum = draft.roods.trim() ? parseNonNegativeNumber(draft.roods) : null;
    const perchesNum = draft.perches.trim() ? parseNonNegativeNumber(draft.perches) : null;

    const input: SinglePlotRelayInput = {
      geometry: draftGeometry,
      areaHa: parsedHa,
      ownerName: cleanOwner,
      plotRef: draft.plotRef.trim() || undefined,
      legalityTier: tierNum,
      permitCode: validatedPermit,
      replantingYear: validatedReplantingYear,
      deedArp: draft.deedArp.trim() || undefined,
      acres: acresNum,
      roods: roodsNum,
      perches: perchesNum,
      district: draft.district.trim() || undefined,
      gnDivision: draft.gnDivision.trim() || draft.villageQuery.trim() || undefined,
      allocatedMassKg: Number.isFinite(kgNum) && kgNum > 0 ? kgNum : null,
    };

    try {
      const saved = await onSave(input, addAnother);
      if (saved && addAnother) {
        resetFields();
        onDraftGeometrySet(null, way === "draw" ? "draw" : "pin");
      }
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Could not save plot.");
    }
  }

  const centerText = draftGeometry
    ? (() => {
        const c = getGeometryCenter(draftGeometry);
        return `${c.lat.toFixed(4)}, ${c.lon.toFixed(4)}`;
      })()
    : null;

  const intakeTierHint: LegalityTier =
    draft.legalityTier === "1"
      ? 1
      : draft.legalityTier === "3"
        ? 3
        : 2;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="pd-top">
        <IconButton flat sm onClick={onBack} aria-label="Back to plot list">
          <ArrowLeft size={17} weight="light" aria-hidden="true" />
        </IconButton>
        <div className="min-w-0 flex-1">
          <b className="block text-[16px] font-semibold">Add a plot</b>
          <span className="small block truncate">to {groupName}</span>
        </div>
        {addedCount > 0 ? (
          <Chip variant="lime">{addedCount} added</Chip>
        ) : null}
      </div>

      <div className="pd addf">
        <DeedUploadCard
          ref={deedUploadRef}
          language="en"
          legalityTier={intakeTierHint}
          isOffline={isOffline}
          pendingOfflinePhoto={null}
          compact
          hidePrivacyNote
          onOfflinePhotoReady={() => {}}
          onIntakeComplete={handleIntakeComplete}
        />

        {draft.filledBadgeText ? (
          <div className="filled-badge" role="status">
            <Sparkle size={16} weight="fill" className="shrink-0 text-[var(--forest-3)]" aria-hidden="true" />
            <span>{draft.filledBadgeText}</span>
          </div>
        ) : null}

        {draft.crossCheckStatus === "matched" ? (
          <div className="flex items-center gap-1.5 rounded-[10px] bg-[var(--pass-bg)] px-2.5 py-1.5 text-xs text-[var(--pass)]" role="status">
            <ShieldCheck size={14} weight="light" className="shrink-0" aria-hidden="true" />
            <span>{checkMessages.crossCheckMatched}</span>
          </div>
        ) : null}

        {draft.crossCheckStatus === "discrepancy" ? (
          <div className="flex items-start gap-1.5 rounded-[10px] bg-[var(--review-bg)] px-2.5 py-1.5 text-xs font-medium text-[var(--review)]" role="status">
            <WarningCircle size={14} weight="fill" className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>
              {checkMessages.crossCheckDiscrepancy}
              {draft.crossCheckMismatches.length > 0
                ? ` (${draft.crossCheckMismatches
                    .map((key) => {
                      const labels: Record<string, string> = {
                        acres: checkMessages.acresLabel,
                        roods: checkMessages.roodsLabel,
                        perches: checkMessages.perchesLabel,
                        district: checkMessages.districtLabel,
                        gn_division: checkMessages.gnLabel,
                        permit_number: checkMessages.permitLabel,
                        permit_code: checkMessages.permitLabel,
                        replanting_year: checkMessages.replantingYearLabel,
                      };
                      return labels[key] || key;
                    })
                    .join(", ")})`
                : ""}
            </span>
          </div>
        ) : null}

        {draft.crossCheckStatus === "fallback_used" ? (
          <div className="flex items-start gap-1.5 rounded-[10px] bg-[var(--surface-2)] px-2.5 py-1.5 text-xs text-[var(--ink-2)]" role="status">
            <WarningCircle size={14} weight="fill" className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>{checkMessages.crossCheckFallback}</span>
          </div>
        ) : null}

        {draft.locationMismatchWarning ? (
          <div className="loc-mismatch-banner" role="alert">
            <WarningCircle size={17} weight="fill" className="mt-0.5 shrink-0 text-[var(--review)]" aria-hidden="true" />
            <span>{draft.locationMismatchWarning}</span>
          </div>
        ) : null}

        <div className={`field ${locError ? "bad" : ""}`}>
          <span className="label">
            Plot location<span className="req">required</span>
          </span>
          <div className="ways">
            <button
              type="button"
              className="way"
              aria-pressed={way === "gps"}
              onClick={handleUseGps}
            >
              <Crosshair size={18} weight="light" aria-hidden="true" />
              <span>My location</span>
            </button>
            <button
              type="button"
              className="way"
              aria-pressed={way === "pin"}
              onClick={() => {
                onWayChange("pin");
                onDraftGeometrySet(null, "pin");
              }}
            >
              <MapPin size={18} weight="light" aria-hidden="true" />
              <span>Drop a pin</span>
            </button>
            <button
              type="button"
              className="way"
              aria-pressed={way === "draw"}
              onClick={() => {
                onWayChange("draw");
                onDraftGeometrySet(null, "draw");
              }}
            >
              <Polygon size={18} weight="light" aria-hidden="true" />
              <span>Draw boundary</span>
            </button>
            <button
              type="button"
              className="way"
              aria-pressed={way === "file"}
              onClick={() => geoFileInputRef.current?.click()}
            >
              <FileArrowUp size={18} weight="light" aria-hidden="true" />
              <span>Farmer&apos;s map file</span>
            </button>
            <input
              ref={geoFileInputRef}
              type="file"
              accept=".geojson,.json,.kml"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void handleFarmerMapFile(f);
              }}
            />
          </div>

          <div className="maphint">
            {draftGeometry ? (
              <>
                <CheckCircle
                  size={16}
                  weight="fill"
                  className="shrink-0 text-[var(--pass)]"
                  aria-hidden="true"
                />
                <span>
                  {way === "draw" && draftVertexCount >= 3
                    ? `${draftVertexCount} corners (${draftEstimatedHa?.toFixed(2) ?? parsedHa.toFixed(2)} ha)`
                    : `Plot marked (${centerText})`}
                </span>
                {way === "draw" && draftVertexCount > 0 ? (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={onUndoVertex}
                  >
                    <ArrowUUpLeft size={15} weight="light" aria-hidden="true" />
                    <span>Undo</span>
                  </button>
                ) : null}
              </>
            ) : way === "draw" ? (
              <>
                <HandPointing size={16} weight="light" aria-hidden="true" />
                <span>
                  {draftVertexCount > 0
                    ? `${draftVertexCount} of at least 3 corners`
                    : "Click each corner of the plot on the map."}
                </span>
                {draftVertexCount > 0 ? (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={onUndoVertex}
                  >
                    <ArrowUUpLeft size={15} weight="light" aria-hidden="true" />
                    <span>Undo</span>
                  </button>
                ) : null}
              </>
            ) : (
              <>
                <HandPointing size={16} weight="light" aria-hidden="true" />
                <span>Click the map to drop a pin.</span>
              </>
            )}
          </div>
          <span className="ferr">Mark the plot on the map first.</span>
        </div>

        <div className="relative">
          <label className="search input m-0">
            <MagnifyingGlass size={18} weight="light" className="adorn" aria-hidden="true" />
            <input
              value={draft.villageQuery}
              onChange={(e) => {
                villageUserTypedRef.current = true;
                updateField("villageQuery", e.target.value);
              }}
              placeholder="Find a village or GN division"
              aria-label="Find a village or GN division"
            />
          </label>
          {villageOpen && villageResults.length > 0 ? (
            <div className="card absolute left-0 right-0 top-[50px] z-20 max-h-48 overflow-auto p-1.5 shadow-lg">
              {villageResults.map((gn) => (
                <button
                  key={`${gn.adm4_pcode}-${gn.gn_division}`}
                  type="button"
                  className="flex w-full items-center justify-between rounded-[10px] px-3 py-2 text-left text-[13px] hover:bg-[var(--surface-2)]"
                  onClick={() => {
                    villageUserTypedRef.current = false;
                    onDraftChange((prev) => ({
                      ...prev,
                      villageQuery: `${gn.gn_division}, ${gn.district}`,
                      district: gn.district,
                      gnDivision: gn.gn_division,
                      locationMismatchWarning: null,
                      lowConfidenceFields: prev.lowConfidenceFields.filter(
                        (f) => f !== "district" && f !== "gn_division",
                      ),
                    }));
                    setVillageOpen(false);
                    onFlyToLatLon(gn.center_lat, gn.center_lon, 14);
                  }}
                >
                  <b className="font-medium">{gn.gn_division}</b>
                  <span className="small">{gn.district}</span>
                </button>
              ))}
            </div>
          ) : null}
        </div>

        <div
          className={`field ${haError ? "bad" : ""} ${
            needsReview("declared_area_ha") ||
            needsReview("acres") ||
            needsReview("roods") ||
            needsReview("perches")
              ? "needs-review"
              : ""
          }`}
        >
          <span className="label">
            Plot size<span className="req">required</span>
          </span>
          <label className={`input ${overPinCap ? "bad" : ""}`}>
            <input
              inputMode="decimal"
              value={draft.haInput}
              onChange={(e) => {
                updateField("haInput", e.target.value, [
                  "declared_area_ha",
                  "acres",
                  "roods",
                  "perches",
                ]);
                setHaError(false);
              }}
              placeholder="e.g. 1.20"
            />
            <span className="adorn">ha</span>
          </label>
          <details
            className="more mt-1"
            open={arpOpen}
            onToggle={(e) => setArpOpen((e.currentTarget as HTMLDetailsElement).open)}
          >
            <summary className="py-2 text-[12.5px]">
              <span>Enter Acres / Roods / Perches (A-R-P)</span>
              <span className="opt">optional</span>
              <CaretDown size={14} weight="light" className="more-caret" aria-hidden="true" />
            </summary>
            <div className="in pt-1">
              <div className="grid grid-cols-3 gap-2">
                <label className="input h-[40px]">
                  <input
                    inputMode="numeric"
                    value={draft.acres}
                    onChange={(e) => {
                      onDraftChange((prev) =>
                        applyArpInputsToAddPlotDraft(prev, { acres: e.target.value }),
                      );
                      setHaError(false);
                    }}
                    placeholder="0"
                    aria-label="Acres"
                  />
                  <span className="adorn">A</span>
                </label>
                <label className="input h-[40px]">
                  <input
                    inputMode="numeric"
                    value={draft.roods}
                    onChange={(e) => {
                      onDraftChange((prev) =>
                        applyArpInputsToAddPlotDraft(prev, { roods: e.target.value }),
                      );
                      setHaError(false);
                    }}
                    placeholder="0"
                    aria-label="Roods"
                  />
                  <span className="adorn">R</span>
                </label>
                <label className="input h-[40px]">
                  <input
                    inputMode="decimal"
                    value={draft.perches}
                    onChange={(e) => {
                      onDraftChange((prev) =>
                        applyArpInputsToAddPlotDraft(prev, { perches: e.target.value }),
                      );
                      setHaError(false);
                    }}
                    placeholder="0"
                    aria-label="Perches"
                  />
                  <span className="adorn">P</span>
                </label>
              </div>
              <span className="hint">
                Automatically converts to hectares using Sri Lankan survey constants.
              </span>
            </div>
          </details>
          {draft.deedArp ? (
            <span className="hint">Deed extent: {draft.deedArp}</span>
          ) : null}
          {needsReview("declared_area_ha") ||
          needsReview("acres") ||
          needsReview("roods") ||
          needsReview("perches") ? (
            <span className="review-hint">
              <WarningCircle size={13} weight="fill" aria-hidden="true" />
              <span>Please check plot extent</span>
            </span>
          ) : null}
          <span className="hint">
            {overPinCap ? (
              <span className="text-[var(--review)]">
                Over 4.00 ha: draw the boundary instead of a pin.
              </span>
            ) : (
              "A pin is fine up to 4.00 ha. Above that, draw the boundary."
            )}
          </span>
          <span className="ferr">
            {overPinCap
              ? "Plots over 4.00 ha need a drawn boundary."
              : "Add a valid plot size in hectares."}
          </span>
        </div>

        <div
          className={`field ${ownerError ? "bad" : ""} ${
            needsReview("owner_name") ? "needs-review" : ""
          }`}
        >
          <span className="label">
            Farmer or estate name<span className="req">required</span>
          </span>
          <label className="input">
            <User size={18} weight="light" className="adorn" aria-hidden="true" />
            <input
              value={draft.ownerName}
              onChange={(e) => {
                updateField("ownerName", e.target.value, ["owner_name"]);
                setOwnerError(false);
              }}
              placeholder="e.g. K. Perera or Hapugoda Estate"
            />
          </label>
          {needsReview("owner_name") ? (
            <span className="review-hint">
              <WarningCircle size={13} weight="fill" aria-hidden="true" />
              <span>Please check owner name</span>
            </span>
          ) : null}
          <span className="ferr">Add the farmer or estate name.</span>
        </div>

        <details
          className="more"
          open={moreOpen}
          onToggle={(e) => setMoreOpen((e.currentTarget as HTMLDetailsElement).open)}
        >
          <summary>
            <span>More details</span>
            <span className="opt">optional</span>
            <CaretDown size={15} weight="light" className="more-caret" aria-hidden="true" />
          </summary>
          <div className="in">
            <div className="field">
              <span className="label">Plot reference</span>
              <label className="input">
                <input
                  value={draft.plotRef}
                  onChange={(e) => updateField("plotRef", e.target.value, ["plot_ref"])}
                  placeholder="Fills itself if left blank"
                />
              </label>
            </div>
            <div className="field">
              <span className="label">Land papers</span>
              <label className="input">
                <select
                  value={draft.legalityTier}
                  onChange={(e) =>
                    updateField(
                      "legalityTier",
                      e.target.value as "" | "1" | "2" | "3",
                      ["legality_tier"],
                    )
                  }
                >
                  <option value="">Not sure</option>
                  <option value="1">Deed and permit</option>
                  <option value="2">Deed or permit only</option>
                  <option value="3">Family land, no deed in my name</option>
                </select>
              </label>
            </div>
            <div
              className={`field ${permitError ? "bad" : ""} ${
                needsReview("permit_code") ? "needs-review" : ""
              }`}
            >
              <span className="label">Rubber permit number</span>
              <label className="input">
                <input
                  value={draft.permitCode}
                  onChange={(e) => {
                    updateField("permitCode", e.target.value, ["permit_code"]);
                    setPermitError(false);
                  }}
                  placeholder="e.g. 2018/1/RP/04/S/KL/0088"
                />
              </label>
              {needsReview("permit_code") ? (
                <span className="review-hint">
                  <WarningCircle size={13} weight="fill" aria-hidden="true" />
                  <span>Please check 7-part permit code</span>
                </span>
              ) : null}
              <span className="ferr">
                Use the 7-part RDD format: YYYY/cycle/NP|RP/range/S|E/DISTRICT/serial.
              </span>
            </div>
            <div
              className={`field ${replantingYearError ? "bad" : ""} ${
                needsReview("replanting_year") ? "needs-review" : ""
              }`}
            >
              <span className="label">Replanting year</span>
              <label className="input">
                <input
                  inputMode="numeric"
                  maxLength={4}
                  value={draft.replantingYear}
                  onChange={(e) => {
                    updateField("replantingYear", e.target.value, ["replanting_year"]);
                    setReplantingYearError(false);
                  }}
                  placeholder="e.g. 2022"
                />
              </label>
              {needsReview("replanting_year") ? (
                <span className="review-hint">
                  <WarningCircle size={13} weight="fill" aria-hidden="true" />
                  <span>Please check replanting year</span>
                </span>
              ) : null}
              <span className="ferr">
                Enter a valid 4-digit year (1950 to 2100).
              </span>
            </div>
            <div
              className={`field ${needsReview("district") ? "needs-review" : ""}`}
            >
              <span className="label">District</span>
              <label className="input">
                <input
                  value={draft.district}
                  onChange={(e) => {
                    onDraftChange((prev) => ({
                      ...prev,
                      district: e.target.value,
                      locationMismatchWarning: null,
                      lowConfidenceFields: prev.lowConfidenceFields.filter((f) => f !== "district"),
                    }));
                  }}
                  placeholder="e.g. Kalutara"
                />
              </label>
              {needsReview("district") ? (
                <span className="review-hint">
                  <WarningCircle size={13} weight="fill" aria-hidden="true" />
                  <span>Please check district</span>
                </span>
              ) : null}
            </div>
            <div
              className={`field ${needsReview("gn_division") ? "needs-review" : ""}`}
            >
              <span className="label">GN division</span>
              <label className="input">
                <input
                  value={draft.gnDivision}
                  onChange={(e) => {
                    onDraftChange((prev) => ({
                      ...prev,
                      gnDivision: e.target.value,
                      locationMismatchWarning: null,
                      lowConfidenceFields: prev.lowConfidenceFields.filter((f) => f !== "gn_division"),
                    }));
                  }}
                  placeholder="e.g. Dodangoda"
                />
              </label>
              {needsReview("gn_division") ? (
                <span className="review-hint">
                  <WarningCircle size={13} weight="fill" aria-hidden="true" />
                  <span>Please check GN division</span>
                </span>
              ) : null}
            </div>
            <div className="field">
              <span className="label">Rubber weight</span>
              <label className="input">
                <input
                  inputMode="decimal"
                  value={draft.allocatedKg}
                  onChange={(e) => updateField("allocatedKg", e.target.value)}
                  placeholder="For volume checks"
                />
                <span className="adorn">kg</span>
              </label>
            </div>
          </div>
        </details>

        <p className="privacy">
          <ShieldCheck
            size={17}
            weight="light"
            className="mt-0.5 shrink-0 text-[var(--pass)]"
            aria-hidden="true"
          />
          <span>
            ID and phone numbers are hidden. Farmer names are left out of watchdog summaries and EU files.
          </span>
        </p>

        {submitError ? (
          <p role="alert" className="text-xs font-medium text-[var(--block)]">
            {submitError}
          </p>
        ) : null}
      </div>

      <div className="lp-foot">
        <button
          type="button"
          className="btn btn-line"
          disabled={saving}
          onClick={() => void handleSaveClick(false)}
        >
          {saving ? "Saving..." : "Save and finish"}
        </button>
        <button
          type="button"
          className="btn btn-lime flex-1"
          disabled={saving}
          onClick={() => void handleSaveClick(true)}
        >
          {saving ? "Saving..." : "Save and add another"}
        </button>
      </div>
    </div>
  );
}
