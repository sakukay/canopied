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
  User,
} from "@phosphor-icons/react";
import { IconButton } from "@/components/kit/Button";
import { Chip } from "@/components/kit/Chip";
import { useToast } from "@/components/kit/ToastProvider";
import type { WatchDraftMode } from "@/components/watch/WatchForestMap";
import {
  searchGnDivisions,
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
import type { SinglePlotRelayInput } from "@/lib/batchUpload";

interface AddPlotPanelProps {
  groupName: string;
  addedCount: number;
  way: "gps" | "pin" | "draw" | "file";
  draftGeometry: GeoJsonGeometry | null;
  draftVertexCount: number;
  draftEstimatedHa: number | null;
  saving: boolean;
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
  draftGeometry,
  draftVertexCount,
  draftEstimatedHa,
  saving,
  onWayChange,
  onDraftGeometrySet,
  onUndoVertex,
  onFlyToLatLon,
  onBack,
  onSave,
}: AddPlotPanelProps) {
  const { showToast } = useToast();
  const [haInput, setHaInput] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [plotRef, setPlotRef] = useState("");
  const [legalityTier, setLegalityTier] = useState<"" | "1" | "2" | "3">("");
  const [permitCode, setPermitCode] = useState("");
  const [district, setDistrict] = useState("");
  const [gnDivision, setGnDivision] = useState("");
  const [allocatedKg, setAllocatedKg] = useState("");

  const [villageQuery, setVillageQuery] = useState("");
  const [villageResults, setVillageResults] = useState<GnCentroid[]>([]);
  const [villageOpen, setVillageOpen] = useState(false);

  const [locError, setLocError] = useState(false);
  const [haError, setHaError] = useState(false);
  const [ownerError, setOwnerError] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const geoFileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (draftEstimatedHa !== null && Number.isFinite(draftEstimatedHa)) {
      setHaInput(draftEstimatedHa.toFixed(2));
      setHaError(false);
    }
  }, [draftEstimatedHa]);

  useEffect(() => {
    if (draftGeometry) {
      setLocError(false);
    }
  }, [draftGeometry]);

  useEffect(() => {
    const trimmed = villageQuery.trim();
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
  }, [villageQuery]);

  const parsedHa = Number.parseFloat(haInput);
  const isPolygon = draftGeometry !== null && draftGeometry.type !== "Point";
  const overPinCap =
    !isPolygon &&
    way !== "draw" &&
    Number.isFinite(parsedHa) &&
    parsedHa > 4.0;

  function resetFields() {
    setHaInput("");
    setOwnerName("");
    setPlotRef("");
    setLegalityTier("");
    setPermitCode("");
    setDistrict("");
    setGnDivision("");
    setAllocatedKg("");
    setVillageQuery("");
    setVillageResults([]);
    setVillageOpen(false);
    setLocError(false);
    setHaError(false);
    setOwnerError(false);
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
        setHaInput(parsed.declaredAreaHa.toFixed(2));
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
    const cleanOwner = ownerName.trim();
    if (!cleanOwner) {
      setOwnerError(true);
      ok = false;
    }
    if (!ok || !draftGeometry) return;

    const kgNum = Number.parseFloat(allocatedKg);
    const tierNum = legalityTier
      ? (Number.parseInt(legalityTier, 10) as LegalityTier)
      : undefined;

    const input: SinglePlotRelayInput = {
      geometry: draftGeometry,
      areaHa: parsedHa,
      ownerName: cleanOwner,
      plotRef: plotRef.trim() || undefined,
      legalityTier: tierNum,
      permitCode: permitCode.trim() || undefined,
      district: district.trim() || undefined,
      gnDivision: gnDivision.trim() || villageQuery.trim() || undefined,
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
              value={villageQuery}
              onChange={(e) => setVillageQuery(e.target.value)}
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
                    setVillageQuery(`${gn.gn_division}, ${gn.district}`);
                    setDistrict(gn.district);
                    setGnDivision(gn.gn_division);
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

        <div className={`field ${haError ? "bad" : ""}`}>
          <span className="label">
            Plot size<span className="req">required</span>
          </span>
          <label className={`input ${overPinCap ? "bad" : ""}`}>
            <input
              inputMode="decimal"
              value={haInput}
              onChange={(e) => {
                setHaInput(e.target.value);
                setHaError(false);
              }}
              placeholder="e.g. 1.20"
            />
            <span className="adorn">ha</span>
          </label>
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

        <div className={`field ${ownerError ? "bad" : ""}`}>
          <span className="label">
            Farmer or estate name<span className="req">required</span>
          </span>
          <label className="input">
            <User size={18} weight="light" className="adorn" aria-hidden="true" />
            <input
              value={ownerName}
              onChange={(e) => {
                setOwnerName(e.target.value);
                setOwnerError(false);
              }}
              placeholder="e.g. K. Perera or Hapugoda Estate"
            />
          </label>
          <span className="ferr">Add the farmer or estate name.</span>
        </div>

        <details className="more">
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
                  value={plotRef}
                  onChange={(e) => setPlotRef(e.target.value)}
                  placeholder="Fills itself if left blank"
                />
              </label>
            </div>
            <div className="field">
              <span className="label">Land papers</span>
              <label className="input">
                <select
                  value={legalityTier}
                  onChange={(e) =>
                    setLegalityTier(e.target.value as "" | "1" | "2" | "3")
                  }
                >
                  <option value="">Not sure</option>
                  <option value="1">Deed and permit</option>
                  <option value="2">Permit only</option>
                  <option value="3">Family land, no deed in my name</option>
                </select>
              </label>
            </div>
            <div className="field">
              <span className="label">Rubber permit number</span>
              <label className="input">
                <input
                  value={permitCode}
                  onChange={(e) => setPermitCode(e.target.value)}
                  placeholder="e.g. 2018/1/RP/04/S/KL/0088"
                />
              </label>
            </div>
            <div className="field">
              <span className="label">District</span>
              <label className="input">
                <input
                  value={district}
                  onChange={(e) => setDistrict(e.target.value)}
                  placeholder="e.g. Kalutara"
                />
              </label>
            </div>
            <div className="field">
              <span className="label">GN division</span>
              <label className="input">
                <input
                  value={gnDivision}
                  onChange={(e) => setGnDivision(e.target.value)}
                  placeholder="e.g. Dodangoda"
                />
              </label>
            </div>
            <div className="field">
              <span className="label">Rubber weight</span>
              <label className="input">
                <input
                  inputMode="decimal"
                  value={allocatedKg}
                  onChange={(e) => setAllocatedKg(e.target.value)}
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
