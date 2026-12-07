"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Compass,
  FileUp,
  Languages,
  MapPin,
  RotateCcw,
  ShieldCheck,
} from "lucide-react";
import { BRAND } from "@/config/brand";
import {
  ApiError,
  auditPlot,
  type DocumentIntakeResult,
  fetchNearbyReserves,
  type GeoJsonGeometry,
  type LanguageCode,
  type LegalityTier,
  type PlotAuditResult,
  type ReserveFeatureCollection,
} from "@/lib/api";
import {
  buildPointGeometry,
  getGeometryCenter,
  parseUploadedMapFile,
  roundCoord6,
} from "@/lib/geo";
import DeedUploadCard from "@/components/check/DeedUploadCard";
import type { MapFocusTarget } from "@/components/check/PlotMap";
import VerdictResultPanel from "@/components/check/VerdictResultPanel";
import enMessages from "../../../messages/en.json";
import siMessages from "../../../messages/si.json";
import taMessages from "../../../messages/ta.json";

const PlotMap = dynamic(() => import("@/components/check/PlotMap"), {
  ssr: false,
  loading: () => (
    <div className="flex h-[320px] items-center justify-center rounded-[8px] border border-border bg-surface-subtle text-sm text-ink-secondary sm:h-[380px]">
      Loading satellite map...
    </div>
  ),
});

const MESSAGES_BY_LANG: Record<LanguageCode, typeof enMessages> = {
  en: enMessages,
  si: siMessages,
  ta: taMessages,
};

const LANGUAGE_OPTIONS: { code: LanguageCode; label: string }[] = [
  { code: "en", label: "EN" },
  { code: "si", label: "සිංහල" },
  { code: "ta", label: "தமிழ்" },
];

const TIER_OPTIONS: {
  tier: LegalityTier;
  title: string;
  description: string;
}[] = [
  {
    tier: 1,
    title: "Deed and permit",
    description: "I have a land deed or survey plan plus an RDD permit.",
  },
  {
    tier: 2,
    title: "Permit only",
    description: "I have an RDD smallholder or estate rubber permit.",
  },
  {
    tier: 3,
    title: "Family land, no deed in my name",
    description: "Undivided or inherited land. Generates Form RC123 checklist.",
  },
];

function parseOptionalNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number.parseFloat(trimmed);
  return Number.isFinite(num) ? num : null;
}

export default function PlotCheckClient() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const initialLangParam = searchParams.get("lang");
  const initialLanguage: LanguageCode =
    initialLangParam === "si" || initialLangParam === "ta" ? initialLangParam : "en";

  const [language, setLanguage] = useState<LanguageCode>(initialLanguage);
  const [geometry, setGeometry] = useState<GeoJsonGeometry | null>(() =>
    buildPointGeometry(80.12, 6.58),
  );
  const [latInput, setLatInput] = useState("6.580000");
  const [lonInput, setLonInput] = useState("80.120000");
  const [areaInput, setAreaInput] = useState("1.0");
  const [focusTarget, setFocusTarget] = useState<MapFocusTarget | null>({
    lat: 6.58,
    lon: 80.12,
    zoom: 14,
    seq: 0,
  });
  const [reserves, setReserves] = useState<ReserveFeatureCollection | null>(null);
  const [gpsMessage, setGpsMessage] = useState<string | null>(null);
  const [mapError, setMapError] = useState<string | null>(null);
  const [centroidNotice, setCentroidNotice] = useState<string | null>(null);

  const [legalityTier, setLegalityTier] = useState<LegalityTier>(1);
  const [ownerName, setOwnerName] = useState("");
  const [acresInput, setAcresInput] = useState("");
  const [roodsInput, setRoodsInput] = useState("");
  const [perchesInput, setPerchesInput] = useState("");
  const [deedDistrict, setDeedDistrict] = useState("");
  const [deedGn, setDeedGn] = useState("");
  const [permitCode, setPermitCode] = useState("");
  const [rddReferenceId, setRddReferenceId] = useState("");

  const [filledFields, setFilledFields] = useState<Set<string>>(new Set());
  const [lowConfFields, setLowConfFields] = useState<Set<string>>(new Set());

  const [isAuditing, setIsAuditing] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [auditResult, setAuditResult] = useState<PlotAuditResult | null>(null);

  const mapFileInputRef = useRef<HTMLInputElement | null>(null);
  const resultSectionRef = useRef<HTMLDivElement | null>(null);
  const seqCounterRef = useRef(1);

  useEffect(() => {
    const paramLang = searchParams.get("lang");
    if (paramLang === "en" || paramLang === "si" || paramLang === "ta") {
      setLanguage(paramLang);
    }
  }, [searchParams]);

  const messages = useMemo(() => MESSAGES_BY_LANG[language], [language]);

  const loadReservesForCoord = useCallback(async (lat: number, lon: number) => {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
    try {
      const data = await fetchNearbyReserves(lat, lon, 15);
      setReserves(data);
    } catch {
      // Non-blocking overlay lookup.
    }
  }, []);

  useEffect(() => {
    void loadReservesForCoord(6.58, 80.12);
  }, [loadReservesForCoord]);

  function handleLanguageSwitch(nextLang: LanguageCode) {
    setLanguage(nextLang);
    const params = new URLSearchParams(searchParams.toString());
    params.set("lang", nextLang);
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  }

  function triggerMapFocus(lat: number, lon: number, zoom = 15) {
    seqCounterRef.current += 1;
    setFocusTarget({ lat, lon, zoom, seq: seqCounterRef.current });
  }

  const handleMapGeometryChange = useCallback(
    (nextGeom: GeoJsonGeometry | null, estimatedAreaHa?: number | null) => {
      setMapError(null);
      setGeometry(nextGeom);
      if (!nextGeom) return;

      if (nextGeom.type === "Point") {
        const [lon, lat] = nextGeom.coordinates;
        setLonInput(lon.toFixed(6));
        setLatInput(lat.toFixed(6));
        void loadReservesForCoord(lat, lon);
      } else {
        const center = getGeometryCenter(nextGeom);
        setLonInput(center.lon.toFixed(6));
        setLatInput(center.lat.toFixed(6));
        void loadReservesForCoord(center.lat, center.lon);
        if (estimatedAreaHa !== null && estimatedAreaHa !== undefined) {
          setAreaInput(estimatedAreaHa.toFixed(2));
        }
      }
    },
    [loadReservesForCoord],
  );

  function handleCaptureGps() {
    setMapError(null);
    setGpsMessage(null);

    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGpsMessage(
        "Browser GPS is unavailable on this device. Tap the map or enter latitude and longitude manually below.",
      );
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (position) => {
        const lat = roundCoord6(position.coords.latitude);
        const lon = roundCoord6(position.coords.longitude);
        const pointGeom = buildPointGeometry(lon, lat);
        setGeometry(pointGeom);
        setLatInput(lat.toFixed(6));
        setLonInput(lon.toFixed(6));
        triggerMapFocus(lat, lon, 16);
        void loadReservesForCoord(lat, lon);
        setGpsMessage(
          `GPS location captured (${lat.toFixed(6)}, ${lon.toFixed(6)}). Verify your plot size below.`,
        );
      },
      () => {
        setGpsMessage(
          "Location access was denied or timed out. You can tap the map or enter latitude and longitude below.",
        );
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 },
    );
  }

  function handleSetPinFromInputs() {
    setMapError(null);
    setGpsMessage(null);
    const lat = Number.parseFloat(latInput);
    const lon = Number.parseFloat(lonInput);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
      setMapError("Latitude must be a valid number between -90 and 90.");
      return;
    }
    if (!Number.isFinite(lon) || lon < -180 || lon > 180) {
      setMapError("Longitude must be a valid number between -180 and 180.");
      return;
    }
    const nextGeom = buildPointGeometry(lon, lat);
    setGeometry(nextGeom);
    setLatInput(roundCoord6(lat).toFixed(6));
    setLonInput(roundCoord6(lon).toFixed(6));
    triggerMapFocus(lat, lon, 15);
    void loadReservesForCoord(lat, lon);
  }

  async function handleMapFileUpload(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setMapError(null);
    setGpsMessage(null);

    try {
      const parsed = await parseUploadedMapFile(file);
      setGeometry(parsed.geometry);
      setLatInput(parsed.center.lat.toFixed(6));
      setLonInput(parsed.center.lon.toFixed(6));
      if (parsed.declaredAreaHa !== null) {
        setAreaInput(parsed.declaredAreaHa.toFixed(2));
      }
      if (parsed.geometry.type === "Point") {
        triggerMapFocus(parsed.center.lat, parsed.center.lon, 15);
      }
      void loadReservesForCoord(parsed.center.lat, parsed.center.lon);
      setGpsMessage(`Loaded boundary from ${file.name}.`);
    } catch (err) {
      setMapError(err instanceof Error ? err.message : "Could not parse uploaded map file.");
    } finally {
      event.target.value = "";
    }
  }

  function handleIntakeComplete(intake: DocumentIntakeResult) {
    const nextFilled = new Set<string>();
    const fields = intake.fields;

    if (fields.owner_name?.value) {
      setOwnerName(String(fields.owner_name.value));
      nextFilled.add("owner_name");
    }
    if (fields.acres?.value !== null && fields.acres?.value !== undefined) {
      setAcresInput(String(fields.acres.value));
      nextFilled.add("acres");
    }
    if (fields.roods?.value !== null && fields.roods?.value !== undefined) {
      setRoodsInput(String(fields.roods.value));
      nextFilled.add("roods");
    }
    if (fields.perches?.value !== null && fields.perches?.value !== undefined) {
      setPerchesInput(String(fields.perches.value));
      nextFilled.add("perches");
    }
    if (fields.district?.value) {
      setDeedDistrict(String(fields.district.value));
      nextFilled.add("district");
    }
    if (fields.gn_division?.value) {
      setDeedGn(String(fields.gn_division.value));
      nextFilled.add("gn_division");
    }
    if (fields.permit_number?.value) {
      setPermitCode(String(fields.permit_number.value));
      nextFilled.add("permit_number");
    }
    if (fields.rdd_reference_id?.value) {
      setRddReferenceId(String(fields.rdd_reference_id.value));
      nextFilled.add("rdd_reference_id");
    }

    setLegalityTier(intake.legality_tier);
    setFilledFields(nextFilled);
    setLowConfFields(intake.degraded ? new Set() : new Set(intake.low_confidence_fields));

    if (intake.gn_centroid) {
      triggerMapFocus(intake.gn_centroid.center_lat, intake.gn_centroid.center_lon, 14);
      void loadReservesForCoord(intake.gn_centroid.center_lat, intake.gn_centroid.center_lon);
      setCentroidNotice(
        `Map centered near ${intake.gn_centroid.gn_division} GN (${intake.gn_centroid.district}). Tap the map or capture GPS to set your exact plot pin.`,
      );
    } else {
      setCentroidNotice(null);
    }
  }

  function handleResetPaperFields() {
    setOwnerName("");
    setAcresInput("");
    setRoodsInput("");
    setPerchesInput("");
    setDeedDistrict("");
    setDeedGn("");
    setPermitCode("");
    setRddReferenceId("");
    setFilledFields(new Set());
    setLowConfFields(new Set());
    setCentroidNotice(null);
  }

  async function handleCheckPlot() {
    setAuditError(null);
    if (!geometry) {
      setAuditError("Please capture GPS, drop a pin, or draw your land boundary on the map.");
      return;
    }

    const parsedArea = parseOptionalNumber(areaInput);
    const acres = parseOptionalNumber(acresInput);
    const roods = parseOptionalNumber(roodsInput);
    const perches = parseOptionalNumber(perchesInput);

    setIsAuditing(true);
    try {
      const result = await auditPlot({
        geometry,
        declared_area_ha: parsedArea,
        auto_repair_geometry: false,
        acres,
        roods,
        perches,
        deed_district: deedDistrict.trim() || null,
        deed_gn: deedGn.trim() || null,
        owner_name: ownerName.trim() || null,
        permit_code: permitCode.trim() || null,
        rdd_reference_id: rddReferenceId.trim() || null,
        legality_tier: legalityTier,
        language,
        include_ai_explanation: true,
      });
      setAuditResult(result);
      setTimeout(() => {
        resultSectionRef.current?.scrollIntoView({ behavior: "auto", block: "start" });
      }, 50);
    } catch (err) {
      if (err instanceof ApiError) {
        setAuditError(err.detail);
      } else if (err instanceof Error) {
        setAuditError(err.message);
      } else {
        setAuditError("Could not complete plot check. Please try again.");
      }
    } finally {
      setIsAuditing(false);
    }
  }

  function fieldHighlightClass(fieldName: string): string {
    if (lowConfFields.has(fieldName)) {
      return "border-review-border bg-review-bg focus:border-review-ink";
    }
    return "border-border bg-surface focus:border-border-strong";
  }

  function fieldBadge(fieldName: string) {
    if (lowConfFields.has(fieldName)) {
      return (
        <span className="text-[11px] font-medium text-review-ink">
          Low confidence. Please check.
        </span>
      );
    }
    if (filledFields.has(fieldName)) {
      return (
        <span className="text-[11px] font-medium text-atlas">
          Filled by {BRAND.assistantName}. Please check.
        </span>
      );
    }
    return null;
  }

  const parsedAreaNum = parseOptionalNumber(areaInput);
  const showPolygonGuidance =
    geometry?.type === "Point" && parsedAreaNum !== null && parsedAreaNum > 4.0;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 pb-28 pt-5 sm:px-6 lg:pb-12">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link
            href="/"
            className="inline-flex min-h-[48px] items-center gap-2 rounded-[6px] border border-border bg-surface px-3 text-sm font-medium text-ink-primary hover:border-border-strong"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Back</span>
          </Link>
          <span className="inline-flex min-h-[32px] items-center rounded-[6px] border border-pass-border bg-pass-bg px-3 text-xs font-medium text-pass-ink">
            Zero Login
          </span>
        </div>

        <div
          className="inline-flex items-center gap-1 rounded-[6px] border border-border bg-surface p-1"
          role="group"
          aria-label="Language switcher"
        >
          <Languages className="ml-2 h-4 w-4 text-ink-muted" aria-hidden="true" />
          {LANGUAGE_OPTIONS.map((opt) => (
            <button
              key={opt.code}
              type="button"
              onClick={() => handleLanguageSwitch(opt.code)}
              aria-pressed={language === opt.code}
              className={`min-h-[48px] rounded-[6px] px-3 text-xs font-medium transition-colors ${
                language === opt.code
                  ? "bg-brand text-white"
                  : "text-ink-secondary hover:bg-surface-subtle"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <section className="flex flex-col gap-1.5">
        <h1 className="text-2xl font-semibold tracking-[-0.02em] text-ink-primary sm:text-[28px] sm:leading-[34px]">
          {messages.check.title}
        </h1>
        <p className="text-[15px] leading-6 text-ink-secondary">{messages.check.subtitle}</p>
      </section>

      <div className="grid gap-6 lg:grid-cols-12">
        <section className="flex flex-col gap-4 lg:col-span-6">
          <div className="flex flex-col gap-3 rounded-[8px] border border-border bg-surface p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[18px] font-semibold text-ink-primary">
                1. Pin or draw your rubber plot
              </h2>
              <span className="text-xs text-ink-muted">EPSG:4326 (6 decimals)</span>
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={handleCaptureGps}
                className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[6px] bg-brand px-4 text-sm font-medium text-white transition-colors hover:bg-brand-hover"
              >
                <Compass className="h-4 w-4" aria-hidden="true" />
                <span>{messages.check.captureLocation}</span>
              </button>

              <input
                ref={mapFileInputRef}
                type="file"
                accept=".geojson,.json,.kml,application/geo+json,application/json"
                onChange={handleMapFileUpload}
                className="sr-only"
                aria-label="Upload GeoJSON or KML boundary"
              />
              <button
                type="button"
                onClick={() => mapFileInputRef.current?.click()}
                className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[6px] border border-border-strong bg-surface px-4 text-sm font-medium text-ink-primary transition-colors hover:bg-surface-subtle"
              >
                <FileUp className="h-4 w-4 text-brand" aria-hidden="true" />
                <span>{messages.check.uploadMap}</span>
              </button>
            </div>

            {gpsMessage && (
              <div className="rounded-[6px] border border-border bg-surface-subtle px-3 py-2 text-xs leading-[18px] text-ink-secondary">
                {gpsMessage}
              </div>
            )}

            {centroidNotice && (
              <div className="rounded-[6px] border border-atlas bg-atlas-soft px-3 py-2 text-xs leading-[18px] text-atlas">
                {centroidNotice}
              </div>
            )}

            {mapError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-[6px] border border-block-border bg-block-bg px-3 py-2 text-xs text-block-ink"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{mapError}</span>
              </div>
            )}

            <PlotMap
              geometry={geometry}
              reserves={reserves}
              focusTarget={focusTarget}
              onGeometryChange={handleMapGeometryChange}
            />

            <div className="grid gap-3 sm:grid-cols-12">
              <label className="flex flex-col gap-1 sm:col-span-4">
                <span className="text-xs font-medium text-ink-secondary">Latitude</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={latInput}
                  onChange={(e) => setLatInput(e.target.value)}
                  className="min-h-[48px] rounded-[6px] border border-border bg-surface px-3 text-[15px] tabular-nums text-ink-primary focus:border-border-strong focus:outline-none sm:text-sm"
                />
              </label>

              <label className="flex flex-col gap-1 sm:col-span-4">
                <span className="text-xs font-medium text-ink-secondary">Longitude</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={lonInput}
                  onChange={(e) => setLonInput(e.target.value)}
                  className="min-h-[48px] rounded-[6px] border border-border bg-surface px-3 text-[15px] tabular-nums text-ink-primary focus:border-border-strong focus:outline-none sm:text-sm"
                />
              </label>

              <div className="flex items-end sm:col-span-4">
                <button
                  type="button"
                  onClick={handleSetPinFromInputs}
                  className="inline-flex min-h-[48px] w-full items-center justify-center gap-1.5 rounded-[6px] border border-border-strong bg-surface-subtle px-3 text-sm font-medium text-ink-primary hover:bg-surface"
                >
                  <MapPin className="h-4 w-4 text-brand" aria-hidden="true" />
                  <span>Set pin</span>
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-ink-secondary">
                  Plot size (ha)
                </span>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={areaInput}
                  onChange={(e) => setAreaInput(e.target.value)}
                  placeholder="e.g. 1.00"
                  className="min-h-[48px] rounded-[6px] border border-border bg-surface px-3 text-[15px] tabular-nums text-ink-primary focus:border-border-strong focus:outline-none sm:text-sm"
                />
              </label>
              <p className="text-xs leading-[18px] text-ink-muted">
                Plots 4.00 ha or smaller may use a single GPS pin with explicit hectares. Plots over 4.00 ha require a closed boundary polygon.
              </p>
              {showPolygonGuidance && (
                <p className="rounded-[6px] border border-review-border bg-review-bg px-3 py-2 text-xs text-review-ink">
                  This plot is larger than 4.00 ha. Please draw the land corners on the map using the polygon tool above.
                </p>
              )}
            </div>
          </div>
        </section>

        <section className="flex flex-col gap-4 lg:col-span-6">
          <div className="flex flex-col gap-3 rounded-[8px] border border-border bg-surface p-4">
            <h2 className="text-[18px] font-semibold text-ink-primary">
              2. Land paper status
            </h2>
            <div className="grid gap-2">
              {TIER_OPTIONS.map((opt) => {
                const selected = legalityTier === opt.tier;
                return (
                  <button
                    key={opt.tier}
                    type="button"
                    onClick={() => setLegalityTier(opt.tier)}
                    aria-pressed={selected}
                    className={`flex min-h-[48px] items-start gap-3 rounded-[6px] border p-3 text-left transition-colors ${
                      selected
                        ? "border-brand bg-brand-soft text-ink-primary"
                        : "border-border bg-surface text-ink-secondary hover:border-border-strong"
                    }`}
                  >
                    <CheckCircle2
                      className={`mt-0.5 h-4 w-4 shrink-0 ${
                        selected ? "text-brand" : "text-ink-muted"
                      }`}
                      aria-hidden="true"
                    />
                    <div className="flex flex-col gap-0.5">
                      <span className="text-sm font-medium text-ink-primary">{opt.title}</span>
                      <span className="text-xs leading-[18px] text-ink-secondary">
                        {opt.description}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <DeedUploadCard
            language={language}
            legalityTier={legalityTier}
            onIntakeComplete={handleIntakeComplete}
          />

          <div className="flex flex-col gap-3 rounded-[8px] border border-border bg-surface p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[18px] font-semibold text-ink-primary">
                3. Deed and permit details
              </h2>
              <button
                type="button"
                onClick={handleResetPaperFields}
                className="inline-flex min-h-[48px] items-center gap-1.5 rounded-[6px] border border-border bg-surface-subtle px-3 text-xs font-medium text-ink-secondary hover:text-ink-primary"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Clear paper fields</span>
              </button>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1 sm:col-span-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-ink-secondary">Owner name</span>
                  {fieldBadge("owner_name")}
                </div>
                <input
                  type="text"
                  value={ownerName}
                  onChange={(e) => setOwnerName(e.target.value)}
                  placeholder="e.g. K. Perera"
                  className={`min-h-[48px] rounded-[6px] border px-3 text-[15px] text-ink-primary focus:outline-none sm:text-sm ${fieldHighlightClass("owner_name")}`}
                />
              </label>

              <div className="grid grid-cols-3 gap-2 sm:col-span-2">
                <label className="flex flex-col gap-1">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className="text-xs font-medium text-ink-secondary">Acres</span>
                    {fieldBadge("acres")}
                  </div>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={acresInput}
                    onChange={(e) => setAcresInput(e.target.value)}
                    placeholder="0"
                    className={`min-h-[48px] rounded-[6px] border px-3 text-[15px] tabular-nums text-ink-primary focus:outline-none sm:text-sm ${fieldHighlightClass("acres")}`}
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className="text-xs font-medium text-ink-secondary">Roods</span>
                    {fieldBadge("roods")}
                  </div>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={roodsInput}
                    onChange={(e) => setRoodsInput(e.target.value)}
                    placeholder="0"
                    className={`min-h-[48px] rounded-[6px] border px-3 text-[15px] tabular-nums text-ink-primary focus:outline-none sm:text-sm ${fieldHighlightClass("roods")}`}
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className="text-xs font-medium text-ink-secondary">Perches</span>
                    {fieldBadge("perches")}
                  </div>
                  <input
                    type="number"
                    min="0"
                    step="0.1"
                    value={perchesInput}
                    onChange={(e) => setPerchesInput(e.target.value)}
                    placeholder="0"
                    className={`min-h-[48px] rounded-[6px] border px-3 text-[15px] tabular-nums text-ink-primary focus:outline-none sm:text-sm ${fieldHighlightClass("perches")}`}
                  />
                </label>
              </div>

              <label className="flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-ink-secondary">Deed district</span>
                  {fieldBadge("district")}
                </div>
                <input
                  type="text"
                  value={deedDistrict}
                  onChange={(e) => setDeedDistrict(e.target.value)}
                  placeholder="e.g. Kalutara"
                  className={`min-h-[48px] rounded-[6px] border px-3 text-[15px] text-ink-primary focus:outline-none sm:text-sm ${fieldHighlightClass("district")}`}
                />
              </label>

              <label className="flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-ink-secondary">
                    Village / GN division
                  </span>
                  {fieldBadge("gn_division")}
                </div>
                <input
                  type="text"
                  value={deedGn}
                  onChange={(e) => setDeedGn(e.target.value)}
                  placeholder="e.g. Dodangoda"
                  className={`min-h-[48px] rounded-[6px] border px-3 text-[15px] text-ink-primary focus:outline-none sm:text-sm ${fieldHighlightClass("gn_division")}`}
                />
              </label>

              <label className="flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-ink-secondary">RDD permit code</span>
                  {fieldBadge("permit_number")}
                </div>
                <input
                  type="text"
                  value={permitCode}
                  onChange={(e) => setPermitCode(e.target.value)}
                  placeholder="e.g. 2018/1/RP/04/S/KL/0088"
                  className={`min-h-[48px] rounded-[6px] border px-3 text-[15px] text-ink-primary focus:outline-none sm:text-sm ${fieldHighlightClass("permit_number")}`}
                />
              </label>

              <label className="flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-ink-secondary">RDD reference ID</span>
                  {fieldBadge("rdd_reference_id")}
                </div>
                <input
                  type="text"
                  value={rddReferenceId}
                  onChange={(e) => setRddReferenceId(e.target.value)}
                  placeholder="Optional reference"
                  className={`min-h-[48px] rounded-[6px] border px-3 text-[15px] text-ink-primary focus:outline-none sm:text-sm ${fieldHighlightClass("rdd_reference_id")}`}
                />
              </label>
            </div>

            {auditError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-[6px] border border-block-border bg-block-bg p-3 text-sm text-block-ink"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{auditError}</span>
              </div>
            )}

            <div className="hidden pt-1 lg:flex">
              <button
                type="button"
                onClick={handleCheckPlot}
                disabled={isAuditing}
                className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[6px] bg-brand px-5 text-sm font-medium text-white transition-colors hover:bg-brand-hover disabled:opacity-60"
              >
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                <span>{isAuditing ? "Checking land..." : "Check my land"}</span>
              </button>
            </div>
          </div>
        </section>
      </div>

      {isAuditing && (
        <section
          aria-live="polite"
          className="flex flex-col gap-3 rounded-[8px] border border-border bg-surface p-5"
        >
          <div className="h-5 w-56 animate-pulse rounded bg-border" />
          <div className="h-4 w-full animate-pulse rounded bg-surface-subtle" />
          <p className="text-xs text-ink-secondary">
            Running TRACES boundary check, HDX GN lookup, WDPA rainforest check, and satellite 2020-vs-today composites...
          </p>
        </section>
      )}

      <div ref={resultSectionRef} id="audit-result">
        {auditResult && !isAuditing && (
          <VerdictResultPanel
            result={auditResult}
            acres={parseOptionalNumber(acresInput)}
            roods={parseOptionalNumber(roodsInput)}
            perches={parseOptionalNumber(perchesInput)}
          />
        )}
      </div>

      <div className="fixed inset-x-0 bottom-0 z-[1000] border-t border-border bg-surface px-4 pb-[max(12px,env(safe-area-inset-bottom))] pt-3 lg:hidden">
        <button
          type="button"
          onClick={handleCheckPlot}
          disabled={isAuditing}
          className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[6px] bg-brand px-5 text-sm font-medium text-white transition-colors hover:bg-brand-hover disabled:opacity-60"
        >
          <ShieldCheck className="h-4 w-4" aria-hidden="true" />
          <span>{isAuditing ? "Checking land..." : "Check my land"}</span>
        </button>
      </div>
    </div>
  );
}
