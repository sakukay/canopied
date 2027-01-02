"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowClockwise,
  ArrowLeft,
  ArrowsOutSimple,
  Camera,
  CaretDown,
  ChartLineDown,
  Check,
  CheckCircle,
  FilePdf,
  FolderOpen,
  GlobeHemisphereWest,
  LockSimple,
  MapPin,
  MapTrifold,
  MinusCircle,
  Polygon,
  TreeEvergreen,
  WarningCircle,
  XCircle,
} from "@phosphor-icons/react";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import { IconButton } from "@/components/kit/Button";
import { DialogModal } from "@/components/kit/DialogModal";
import { PopoverMenu } from "@/components/kit/PopoverMenu";
import { useToast } from "@/components/kit/ToastProvider";
import { AssistantOrb } from "@/components/shell/AssistantOrb";
import CameraCaptureModal from "@/components/ui/CameraCaptureModal";
import { BRAND } from "@/config/brand";
import { MAX_UPLOAD_BYTES, type GeoJsonGeometry, type PhotoInspectionResponse } from "@/lib/api";
import { getRuleLabel } from "@/lib/humanLabels";
import {
  buildPrintableWatchPlotReportHtml,
  buildWatchPlotGeoJson,
  downloadBlobFile,
  printHtmlDocument,
} from "@/lib/landReport";
import type { WatchPlotRecord } from "@/lib/sampleWatchData";

interface PlotDetailPanelProps {
  plot: WatchPlotRecord;
  plotNumber: number;
  totalPlots: number;
  groupName: string;
  isLocked: boolean;
  onBack: () => void;
  onAskAboutPlot: (plot: WatchPlotRecord) => void;
  onConfirmReplanting: (plotId: string) => Promise<void> | void;
  onRemoveFromGroup: (plotId: string) => Promise<void> | void;
  onInspectPhoto?: (plotId: string, file: File) => Promise<PhotoInspectionResponse | null>;
  imageryRefreshing?: boolean;
  onRefreshImagery?: (plotId: string, force?: boolean) => Promise<void> | void;
}

const STROKE_BY_STATUS = {
  pass: "#3FD08A",
  review: "#F5B53C",
  block: "#FF5A4C",
} as const;

function getNormalizedSvgOverlay(geometry: GeoJsonGeometry): {
  kind: "point" | "poly";
  points: string;
} {
  if (geometry.type === "Point") {
    return { kind: "point", points: "" };
  }
  const ring =
    geometry.type === "Polygon"
      ? geometry.coordinates[0] ?? []
      : geometry.coordinates[0]?.[0] ?? [];
  if (ring.length < 3) {
    return { kind: "point", points: "" };
  }
  const lons = ring.map((pt) => pt[0]);
  const lats = ring.map((pt) => pt[1]);
  const minLon = Math.min(...lons);
  const maxLon = Math.max(...lons);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const span = Math.max(maxLon - minLon, maxLat - minLat, 0.0005);
  const cx = (minLon + maxLon) / 2;
  const cy = (minLat + maxLat) / 2;
  const pts = ring
    .map(([lon, lat]) => {
      const x = 50 + ((lon - cx) / span) * 44;
      const y = 50 - ((lat - cy) / span) * 44;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  return { kind: "poly", points: pts };
}

function formatHumanTraceSummary(summary: string): string {
  return summary.replace(/\bCASE_\d+_[A-Z0-9_]+\b/g, (code) => getRuleLabel(code, "en"));
}

export default function PlotDetailPanel({
  plot,
  plotNumber,
  totalPlots,
  groupName,
  isLocked,
  onBack,
  onAskAboutPlot,
  onConfirmReplanting,
  onRemoveFromGroup,
  onInspectPhoto,
  imageryRefreshing = false,
  onRefreshImagery,
}: PlotDetailPanelProps) {
  const { lang, messages } = useLanguage();
  const { showToast } = useToast();
  const [enlargeOpen, setEnlargeOpen] = useState(false);
  const [failedThumbs, setFailedThumbs] = useState<{ "2020": boolean; today: boolean }>({
    "2020": false,
    today: false,
  });
  const [photoMenuOpen, setPhotoMenuOpen] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [photoResult, setPhotoResult] = useState<PhotoInspectionResponse | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const photoBtnRef = useRef<HTMLButtonElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setFailedThumbs({ "2020": false, today: false });
  }, [plot.id, plot.thumb2020Url, plot.thumb2026Url]);

  const effVerdict =
    plot.replantingConfirmed && plot.verdict === "AMBER" ? "GREEN" : plot.verdict;
  const statusKey =
    effVerdict === "GREEN" ? "pass" : effVerdict === "AMBER" ? "review" : "block";

  const overlay = useMemo(() => getNormalizedSvgOverlay(plot.geometry), [plot.geometry]);
  const displayedNote = photoResult?.observation_note ?? plot.photoObservationNote ?? null;
  const displayedAssessment =
    photoResult?.canopy_assessment ?? plot.photoCanopyAssessment ?? null;
  const humanRuleLabel = getRuleLabel(plot.verdictRuleId, lang);
  const verdictHeadline = plot.replantingConfirmed
    ? "Replanting confirmed. Ready to keep selling."
    : plot.uiLabel || humanRuleLabel;

  async function processFieldPhoto(file: File) {
    setPhotoError(null);
    if (file.size <= 0) {
      setPhotoError("Selected canopy photo is empty.");
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setPhotoError("Photo exceeds the 5 MB RAM-only upload limit.");
      return;
    }
    const normalizedMime = (file.type || "").split(";")[0].trim().toLowerCase();
    if (
      normalizedMime &&
      normalizedMime !== "image/jpeg" &&
      normalizedMime !== "image/png" &&
      normalizedMime !== "image/webp"
    ) {
      setPhotoError("Choose a JPEG, PNG, or WebP photo.");
      return;
    }

    if (!onInspectPhoto) {
      setPhotoResult({
        plot_id: plot.id,
        batch_id: "sample",
        verdict: plot.verdict,
        officer_override: null,
        canopy_assessment: "young_rubber",
        observation_note: `RAM-only photo read (${file.name}). Connect backend API for live AI observation; approval stays human-controlled.`,
        degraded: true,
        model_used: null,
        latency_ms: 0,
        auto_approved: false,
      });
      return;
    }

    setPhotoBusy(true);
    try {
      const res = await onInspectPhoto(plot.id, file);
      if (res) {
        setPhotoResult(res);
      }
    } catch (err) {
      setPhotoError(
        err instanceof Error ? err.message : "Could not read photo. Inspect manually.",
      );
    } finally {
      setPhotoBusy(false);
    }
  }

  const clearingChipLabel =
    plot.wdpaOverlap && plot.post2020LossHa === 0
      ? messages.result.insideReserveZeroClearedChip
      : messages.result.clearedPost2020Chip.replace(
          "{loss}",
          plot.post2020LossHa.toFixed(2),
        );

  function renderSatelliteFigure(kind: "2020" | "today") {
    const url = kind === "2020" ? plot.thumb2020Url : plot.thumb2026Url;
    const isBroken = failedThumbs[kind];
    const isFallback = !url || isBroken;
    const stroke = kind === "2020" ? "#FFFFFF" : STROKE_BY_STATUS[statusKey];
    return (
      <figure
        key={`${plot.id}-${kind}-${url || "none"}`}
        className={isFallback ? "sat-is-fallback" : undefined}
      >
        {!isFallback ? (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={url}
              referrerPolicy="no-referrer"
              onError={() =>
                setFailedThumbs((prev) => ({ ...prev, [kind]: true }))
              }
              alt={
                kind === "2020"
                  ? `Satellite view of ${plot.plotRef} in 2020`
                  : `Satellite view of ${plot.plotRef} in the last 6 months`
              }
            />
            <svg
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              className="sat-overlay-svg"
              aria-hidden="true"
            >
              {overlay.kind === "poly" ? (
                <polygon
                  points={overlay.points}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={kind === "2020" ? 1.4 : 1.8}
                  strokeDasharray={kind === "2020" ? "3 2" : undefined}
                />
              ) : (
                <circle
                  cx="50"
                  cy="50"
                  r="7"
                  fill={kind === "2020" ? "rgba(255,255,255,0.25)" : "rgba(201,242,75,0.28)"}
                  stroke={stroke}
                  strokeWidth="1.6"
                />
              )}
            </svg>
          </>
        ) : (
          <div className="sat-fallback">
            {onRefreshImagery ? (
              <button
                type="button"
                className={`sat-retry${imageryRefreshing ? " is-loading" : ""}`}
                aria-label="Load satellite image"
                title="Load satellite image"
                disabled={Boolean(imageryRefreshing)}
                onClick={() => {
                  setFailedThumbs((prev) => ({ ...prev, [kind]: false }));
                  const shouldForce = Boolean(plot.thumb2020Url && plot.thumb2026Url);
                  void onRefreshImagery(plot.id, shouldForce);
                }}
              >
                <ArrowClockwise size={15} weight="light" aria-hidden="true" />
              </button>
            ) : null}
            <GlobeHemisphereWest size={20} weight="light" aria-hidden="true" />
            <span>
              {imageryRefreshing
                ? "Loading satellite image..."
                : kind === "2020"
                  ? plot.baseline2020Forest
                    ? "Forest in 2020"
                    : "Rubber / non-forest in 2020"
                  : plot.post2020LossHa > 0
                    ? `${plot.post2020LossHa.toFixed(2)} ha changed`
                    : "No post-2020 clearing"}
            </span>
          </div>
        )}
        <figcaption>
          <span>{kind === "2020" ? "2020" : "Today"}</span>
          {kind === "today" ? <span>{clearingChipLabel}</span> : null}
        </figcaption>
        {kind === "today" ? (
          <button
            type="button"
            className="zoom"
            aria-label="Enlarge satellite images"
            onClick={() => setEnlargeOpen(true)}
          >
            <ArrowsOutSimple size={15} weight="light" aria-hidden="true" />
          </button>
        ) : null}
      </figure>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="pd-top">
        <IconButton flat sm onClick={onBack} aria-label="Back to list">
          <ArrowLeft size={17} weight="light" aria-hidden="true" />
        </IconButton>
        <span className="small">
          Plot {plotNumber} of {totalPlots}
        </span>
        <span className="flex-1" />
        <button
          type="button"
          className="icon-btn flat sm"
          aria-label={`Ask ${BRAND.assistantName} about this plot`}
          title={`Ask ${BRAND.assistantName} about this plot`}
          onClick={() => onAskAboutPlot(plot)}
        >
          <AssistantOrb size="xs" />
        </button>
      </div>

      <div className="pd">
        <div className="sat">
          {renderSatelliteFigure("2020")}
          {renderSatelliteFigure("today")}
        </div>

        {plot.cloudFallbackNote ? (
          <p className="small mt-2 rounded-[10px] bg-[var(--review-bg)] px-3 py-2 text-[var(--review)]">
            {plot.cloudFallbackNote}
          </p>
        ) : null}

        <h2 className="pd-title">{plot.plotRef}</h2>
        <div className="pd-loc">
          <MapPin size={15} weight="light" aria-hidden="true" />
          <span>
            {plot.gnDivision}
            {plot.dsDivision ? `, ${plot.dsDivision}` : ""} | {plot.district}
          </span>
        </div>

        <div className={`verdict ${statusKey}`}>
          <div className="vh">
            {statusKey === "pass" ? (
              <CheckCircle size={18} weight="fill" aria-hidden="true" />
            ) : statusKey === "review" ? (
              <WarningCircle size={18} weight="fill" aria-hidden="true" />
            ) : (
              <XCircle size={18} weight="fill" aria-hidden="true" />
            )}
            <span>{verdictHeadline}</span>
          </div>
          <p>{plot.explanation}</p>
        </div>

        <div className="tiles3">
          <div className="tile">
            <span className="ti">
              <Polygon size={18} weight="light" aria-hidden="true" />
            </span>
            <span className="tv">
              {plot.areaHa.toFixed(2)}
              <small>ha</small>
            </span>
            <span className="tl">{plot.arpDisplay || "Mapped size"}</span>
          </div>
          <div className="tile">
            <span className="ti">
              <TreeEvergreen size={18} weight="light" aria-hidden="true" />
            </span>
            <span className="tv">
              {plot.wdpaOverlap ? "0" : plot.nearestReserveKm.toFixed(1)}
              <small>km</small>
            </span>
            <span className="tl">
              {plot.wdpaOverlap
                ? "Inside the reserve"
                : `to ${plot.nearestReserveName}`}
            </span>
          </div>
          <div className="tile">
            <span className="ti">
              <ChartLineDown size={18} weight="light" aria-hidden="true" />
            </span>
            <span className="tv">
              {plot.post2020LossHa.toFixed(2)}
              <small>ha</small>
            </span>
            <span className="tl">Forest lost since 2020</span>
          </div>
        </div>

        <div className="kv">
          <div>
            <span>Farmer or estate</span>
            <b>{plot.farmerName}</b>
          </div>
          <div>
            <span>Rubber permit</span>
            <b className="num">{plot.permitCode || "Not added"}</b>
          </div>
          <div>
            <span>Village / division</span>
            <b>
              {plot.gnDivision}
              {plot.dsDivision ? `, ${plot.dsDivision}` : ""}
            </b>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap gap-1.5">
          <button
            type="button"
            className="btn btn-line btn-sm"
            onClick={() => {
              const html = buildPrintableWatchPlotReportHtml(plot, groupName, lang);
              printHtmlDocument(html, `${plot.plotRef}-report.html`);
              showToast(`${plot.plotRef} plot report ready to save as PDF`, "check-circle");
            }}
          >
            <FilePdf size={16} weight="light" aria-hidden="true" />
            <span>Plot report (PDF)</span>
          </button>
          <button
            type="button"
            className="btn btn-line btn-sm"
            onClick={() => {
              const geojson = buildWatchPlotGeoJson(plot);
              downloadBlobFile(
                JSON.stringify(geojson, null, 2),
                `${plot.plotRef}.geojson`,
                "application/geo+json",
              );
              showToast(`${plot.plotRef}.geojson downloaded`, "check-circle");
            }}
          >
            <MapTrifold size={16} weight="light" aria-hidden="true" />
            <span>Map file (.geojson)</span>
          </button>
        </div>
        <p className="small mt-1.5">
          Hand or send these to the farmer. ID and phone numbers are hidden.
        </p>

        <details className="trace mt-3">
          <summary>
            <AssistantOrb size="xs" />
            <span>
              See how {BRAND.assistantName} checked this ({plot.traceSteps.length} steps)
            </span>
            <CaretDown size={16} weight="light" className="trace-chevron" aria-hidden="true" />
          </summary>
          <ol>
            {plot.traceSteps.map((step, idx) => (
              <li key={idx}>
                <b>{step.title}:</b> {formatHumanTraceSummary(step.summary)}
              </li>
            ))}
          </ol>
          <div className="small px-3.5 pb-3">
            Finding: {humanRuleLabel}
          </div>
        </details>

        <div className="pd-actions">
          {isLocked ? (
            <div className="card-2 flex items-center gap-2.5 rounded-[14px] p-3">
              <LockSimple
                size={18}
                weight="fill"
                className="shrink-0 text-[var(--forest-3)]"
                aria-hidden="true"
              />
              <span className="small">
                This group is approved and locked, so this plot can&apos;t be changed.
              </span>
            </div>
          ) : (
            <>
              {plot.verdict === "AMBER" && !plot.replantingConfirmed ? (
                <>
                  <button
                    ref={photoBtnRef}
                    type="button"
                    disabled={photoBusy}
                    className="photo-drop w-full text-left"
                    onClick={() => setPhotoMenuOpen((prev) => !prev)}
                  >
                    <Camera size={24} weight="light" className="shrink-0" aria-hidden="true" />
                    <span className="flex-1">
                      <b className="block text-[14px] font-semibold">
                        {photoBusy ? "Reading photo in RAM..." : "Add a field or drone photo"}
                      </b>
                      <span className="small block">
                        Optional. Read in memory and deleted at once. It never approves the plot by itself.
                      </span>
                    </span>
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    hidden
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = "";
                      if (f) void processFieldPhoto(f);
                    }}
                  />
                  <PopoverMenu
                    open={photoMenuOpen}
                    anchorRef={photoBtnRef}
                    onClose={() => setPhotoMenuOpen(false)}
                    side="top-left"
                    ariaLabel="Field photo source"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setPhotoMenuOpen(false);
                        setCameraOpen(true);
                      }}
                    >
                      <Camera size={17} weight="light" aria-hidden="true" />
                      <span>Take photo</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setPhotoMenuOpen(false);
                        fileInputRef.current?.click();
                      }}
                    >
                      <FolderOpen size={17} weight="light" aria-hidden="true" />
                      <span>Choose file / Gallery</span>
                    </button>
                  </PopoverMenu>
                  {photoError ? (
                    <p role="alert" className="text-xs font-medium text-[var(--block)]">
                      {photoError}
                    </p>
                  ) : null}
                  {displayedNote ? (
                    <div className="card-2 rounded-[14px] p-3 text-xs">
                      {displayedAssessment ? (
                        <p className="font-semibold text-[var(--forest-3)]">
                          Canopy note: {displayedAssessment.replace(/_/g, " ")}
                        </p>
                      ) : null}
                      <p className="mt-1 text-[var(--ink-2)]">{displayedNote}</p>
                    </div>
                  ) : null}

                  <button
                    type="button"
                    className="btn btn-lime btn-split"
                    disabled={actionBusy}
                    onClick={async () => {
                      setActionBusy(true);
                      setActionError(null);
                      try {
                        await onConfirmReplanting(plot.id);
                      } catch (err) {
                        setActionError(
                          err instanceof Error ? err.message : "Could not confirm replanting.",
                        );
                      } finally {
                        setActionBusy(false);
                      }
                    }}
                  >
                    <span>
                      {actionBusy ? "Saving..." : "Confirm: this is replanting"}
                    </span>
                    <span className="bi">
                      <Check size={16} weight="regular" aria-hidden="true" />
                    </span>
                  </button>
                </>
              ) : null}

              {!plot.removedFromShipment ? (
                <button
                  type="button"
                  className="btn btn-danger"
                  disabled={actionBusy}
                  onClick={async () => {
                    setActionBusy(true);
                    setActionError(null);
                    try {
                      await onRemoveFromGroup(plot.id);
                    } catch (err) {
                      setActionError(
                        err instanceof Error ? err.message : "Could not remove plot.",
                      );
                    } finally {
                      setActionBusy(false);
                    }
                  }}
                >
                  <MinusCircle size={17} weight="light" aria-hidden="true" />
                  <span>{actionBusy ? "Removing..." : "Remove from group"}</span>
                </button>
              ) : null}
            </>
          )}

          {actionError ? (
            <p role="alert" className="text-xs font-medium text-[var(--block)]">
              {actionError}
            </p>
          ) : null}

          <button
            type="button"
            className="btn btn-line"
            onClick={() => onAskAboutPlot(plot)}
          >
            <AssistantOrb size="xs" />
            <span>{messages.watch.askAboutPlotBtn}</span>
          </button>
        </div>
      </div>

      <DialogModal
        open={enlargeOpen}
        onClose={() => setEnlargeOpen(false)}
        title={`${plot.plotRef}: 2020 vs Today`}
        subtitle="Cloud-masked Sentinel-2 (10m) · 6-month composites"
        wide
      >
        <div className="watch-page">
          <div className="sat mt-0">
            {renderSatelliteFigure("2020")}
            {renderSatelliteFigure("today")}
          </div>
        </div>
      </DialogModal>

      <CameraCaptureModal
        open={cameraOpen}
        onClose={() => setCameraOpen(false)}
        onCapture={(file) => {
          setCameraOpen(false);
          void processFieldPhoto(file);
        }}
        fileNamePrefix={`canopy-${plot.plotRef.toLowerCase()}`}
      />
    </div>
  );
}
