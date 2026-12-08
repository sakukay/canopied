"use client";

import { useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Satellite,
  Trash2,
} from "lucide-react";
import { BRAND } from "@/config/brand";
import { MAX_UPLOAD_BYTES, type PhotoInspectionResponse } from "@/lib/api";
import type { WatchPlotRecord } from "@/lib/sampleWatchData";
import MediaCaptureButtons from "@/components/ui/MediaCaptureButtons";
import Modal from "@/components/ui/Modal";
import StatusBadge from "@/components/ui/StatusBadge";

interface PlotInspectionModalProps {
  plot: WatchPlotRecord | null;
  isSample?: boolean;
  isBatchApproved?: boolean;
  onClose: () => void;
  onConfirmReplanting: (plotId: string) => Promise<void> | void;
  onRemoveFromShipment: (plotId: string) => Promise<void> | void;
  onInspectPhoto?: (plotId: string, file: File) => Promise<PhotoInspectionResponse | null>;
}

export default function PlotInspectionModal({
  plot,
  isSample = false,
  isBatchApproved = false,
  onClose,
  onConfirmReplanting,
  onRemoveFromShipment,
  onInspectPhoto,
}: PlotInspectionModalProps) {
  const [traceOpen, setTraceOpen] = useState(false);
  const [photoUploading, setPhotoUploading] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [photoResult, setPhotoResult] = useState<PhotoInspectionResponse | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  if (!plot) return null;

  const effectiveVerdict =
    plot.replantingConfirmed && plot.verdict === "AMBER" ? "GREEN" : plot.verdict;

  const displayedNote = photoResult?.observation_note ?? plot.photoObservationNote ?? null;
  const displayedAssessment =
    photoResult?.canopy_assessment ?? plot.photoCanopyAssessment ?? null;

  async function processFieldPhoto(file: File) {
    if (!plot) return;

    setPhotoError(null);
    if (file.size <= 0) {
      setPhotoError("Selected canopy photo is empty.");
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setPhotoError("Canopy photo exceeds the 5 MB RAM-only upload limit.");
      return;
    }
    const normalizedMime = (file.type || "").split(";")[0].trim().toLowerCase();
    if (
      normalizedMime &&
      normalizedMime !== "image/jpeg" &&
      normalizedMime !== "image/png" &&
      normalizedMime !== "image/webp"
    ) {
      setPhotoError("Unsupported file type. Please choose a JPEG, PNG, or WebP photo.");
      return;
    }

    if (!onInspectPhoto) {
      setPhotoResult({
        plot_id: plot.id,
        batch_id: "sample",
        verdict: plot.verdict,
        officer_override: null,
        canopy_assessment: "unclear",
        observation_note: `RAM-only field photo selected (${file.name}). Connect backend API for canopy observation; final approval remains human-controlled.`,
        degraded: true,
        model_used: null,
        latency_ms: 0,
        auto_approved: false,
      });
      return;
    }

    setPhotoUploading(true);
    try {
      const res = await onInspectPhoto(plot.id, file);
      if (res) {
        setPhotoResult(res);
      }
    } catch (err) {
      setPhotoError(
        err instanceof Error ? err.message : "Could not analyze canopy photo. Inspect plot manually.",
      );
    } finally {
      setPhotoUploading(false);
    }
  }

  return (
    <Modal
      open={Boolean(plot)}
      onClose={onClose}
      title={`${plot.plotRef}: ${plot.gnDivision}, ${plot.district}`}
      subtitle={`Rule: ${plot.verdictRuleId} | ${isSample ? "Sample record" : "Live verified plot"}`}
      maxWidthClass="max-w-3xl"
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-border bg-surface-subtle p-3.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <StatusBadge
              verdict={effectiveVerdict}
              label={
                effectiveVerdict === "GREEN"
                  ? "PASS"
                  : effectiveVerdict === "AMBER"
                    ? "REVIEW"
                    : "BLOCK"
              }
            />
            <span className="text-sm font-semibold text-ink-primary">
              {plot.replantingConfirmed
                ? "Human confirmed: normal rubber replanting"
                : plot.uiLabel}
            </span>
          </div>
          <span className="tabular-nums text-xs text-ink-muted">{plot.arpDisplay}</span>
        </div>

        <p className="text-sm leading-6 text-ink-secondary">{plot.explanation}</p>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-2 rounded-[8px] border border-border bg-surface p-3.5">
            <div className="flex items-center justify-between text-xs font-medium text-ink-primary">
              <span>Compare 2020 vs today: 2020 baseline</span>
              <span className="text-ink-muted">JRC 2020</span>
            </div>
            {plot.thumb2020Url ? (
              <div className="overflow-hidden rounded-[6px] border border-border bg-surface-subtle">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={plot.thumb2020Url}
                  alt={`2020 cloud-masked Sentinel-2 composite for ${plot.plotRef}`}
                  className="h-36 w-full object-cover"
                />
              </div>
            ) : (
              <div className="flex h-28 flex-col items-center justify-center gap-1.5 rounded-[6px] border border-border bg-surface-subtle p-3 text-center text-xs text-ink-secondary">
                <Satellite className="h-4 w-4 text-brand" aria-hidden="true" />
                <span>
                  {plot.baseline2020Forest
                    ? "2020 natural forest cover detected in baseline"
                    : "Non-forest rubber land in Dec 2020 baseline"}
                </span>
              </div>
            )}
          </div>

          <div className="flex flex-col gap-2 rounded-[8px] border border-border bg-surface p-3.5">
            <div className="flex items-center justify-between text-xs font-medium text-ink-primary">
              <span>Recent 6-month composite</span>
              <span className="tabular-nums text-ink-muted">
                Loss: {plot.post2020LossHa.toFixed(2)} ha
              </span>
            </div>
            {plot.thumb2026Url ? (
              <div className="overflow-hidden rounded-[6px] border border-border bg-surface-subtle">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={plot.thumb2026Url}
                  alt={`2026 cloud-masked Sentinel-2 composite for ${plot.plotRef}`}
                  className="h-36 w-full object-cover"
                />
              </div>
            ) : (
              <div className="flex h-28 flex-col items-center justify-center gap-1.5 rounded-[6px] border border-border bg-surface-subtle p-3 text-center text-xs text-ink-secondary">
                <Satellite className="h-4 w-4 text-atlas" aria-hidden="true" />
                <span>
                  {plot.post2020LossHa > 0
                    ? `${plot.post2020LossHa.toFixed(2)} ha canopy change (${plot.lossYear ?? "post-2020"})`
                    : "Zero post-2020 canopy clearing detected"}
                </span>
              </div>
            )}
          </div>
        </div>

        {plot.cloudFallbackNote && (
          <div className="rounded-[6px] border border-review-border bg-review-bg px-3 py-2 text-xs text-review-ink">
            {plot.cloudFallbackNote}
          </div>
        )}

        <div className="grid gap-3 rounded-[8px] border border-border bg-surface p-4 text-xs sm:grid-cols-2">
          <div>
            <span className="text-ink-muted">Owner (masked):</span>{" "}
            <span className="font-medium text-ink-primary">
              {plot.farmerName} ({plot.nicMasked})
            </span>
          </div>
          <div>
            <span className="text-ink-muted">RDD Permit:</span>{" "}
            <span className="font-medium text-ink-primary">{plot.permitCode ?? "None"}</span>
          </div>
          <div>
            <span className="text-ink-muted">Reserve distance:</span>{" "}
            <span className="tabular-nums font-medium text-ink-primary">
              {plot.wdpaOverlap
                ? `0.0 km (Overlap with ${plot.nearestReserveName})`
                : `${plot.nearestReserveKm.toFixed(1)} km from ${plot.nearestReserveName}`}
            </span>
          </div>
          <div>
            <span className="text-ink-muted">GN / DS Division:</span>{" "}
            <span className="font-medium text-ink-primary">
              {plot.gnDivision}
              {plot.dsDivision ? `, ${plot.dsDivision}` : ""}
            </span>
          </div>
        </div>

        {plot.verdict === "AMBER" && (
          <div className="flex flex-col gap-2 rounded-[8px] border border-review-border bg-review-bg p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-col gap-0.5">
                <span className="text-xs font-semibold text-review-ink">
                  Optional RAM-only field/drone canopy photo note
                </span>
                <span className="text-[11px] text-ink-secondary">
                  Discarded from RAM immediately after observation. Never auto-approves verdict.
                </span>
              </div>
              <MediaCaptureButtons
                accept="image/jpeg,image/png,image/webp"
                disabled={isBatchApproved}
                busy={photoUploading}
                takePhotoLabel="Take photo"
                chooseFileLabel="Choose file / Gallery"
                busyLabel="Inspecting in RAM..."
                fileInputAriaLabel="Attach canopy photo"
                fileNamePrefix="canopy-photo"
                cameraLabels={{
                  permissionDenied:
                    "Camera permission was denied or blocked by your browser. Choose an existing JPEG, PNG, or WebP photo from your device instead.",
                  noCameraDevice:
                    "No camera device is available on this device. Choose an existing JPEG, PNG, or WebP photo from your device instead.",
                }}
                onFileSelected={(file) => {
                  void processFieldPhoto(file);
                }}
              />
            </div>
            {photoError && (
              <p className="text-xs font-medium text-block-ink">{photoError}</p>
            )}
            {displayedNote && (
              <div className="rounded-[6px] border border-border bg-surface p-2.5 text-xs text-ink-primary">
                {displayedAssessment && (
                  <p className="font-semibold text-atlas">
                    Canopy observation: {displayedAssessment.replace(/_/g, " ")}
                  </p>
                )}
                <p className="mt-0.5 text-ink-secondary">{displayedNote}</p>
                <p className="mt-1 text-[11px] text-ink-muted">
                  Observation only. Verdict remains AMBER until human officer confirms below.
                </p>
              </div>
            )}
          </div>
        )}

        <div className="rounded-[8px] border border-border bg-surface">
          <button
            type="button"
            onClick={() => setTraceOpen((prev) => !prev)}
            aria-expanded={traceOpen}
            className="flex min-h-[48px] w-full items-center justify-between px-4 text-left text-xs font-medium text-ink-primary hover:bg-surface-subtle"
          >
            <span>
              See how {BRAND.assistantName} checked this ({plot.traceSteps.length} steps)
            </span>
            {traceOpen ? (
              <ChevronUp className="h-4 w-4 text-ink-secondary" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-4 w-4 text-ink-secondary" aria-hidden="true" />
            )}
          </button>
          {traceOpen && (
            <div className="flex flex-col gap-2 border-t border-border p-3">
              {plot.traceSteps.map((step, idx) => (
                <div
                  key={idx}
                  className="rounded-[6px] border border-border bg-surface-subtle p-2.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-ink-primary">
                      L{step.level}: {step.title}
                    </span>
                    <span className="tabular-nums text-ink-muted">
                      {step.latencyMs.toFixed(1)} ms
                    </span>
                  </div>
                  <p className="mt-1 text-ink-secondary">{step.summary}</p>
                </div>
              ))}
            </div>
          )}
        </div>

        {actionError && (
          <div
            role="alert"
            className="rounded-[6px] border border-block-border bg-block-bg px-3 py-2 text-xs text-block-ink"
          >
            {actionError}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-3">
          {plot.verdict === "AMBER" && !plot.replantingConfirmed && !isBatchApproved && (
            <button
              type="button"
              disabled={actionBusy}
              onClick={async () => {
                setActionBusy(true);
                setActionError(null);
                try {
                  await onConfirmReplanting(plot.id);
                  onClose();
                } catch (err) {
                  setActionError(
                    err instanceof Error ? err.message : "Could not confirm replanting status.",
                  );
                } finally {
                  setActionBusy(false);
                }
              }}
              className="inline-flex min-h-[48px] items-center gap-2 rounded-[6px] bg-brand px-4 text-sm font-medium text-white hover:bg-brand-hover disabled:opacity-60"
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              <span>{actionBusy ? "Saving..." : "Confirm: this is replanting"}</span>
            </button>
          )}

          {(plot.verdict === "RED" || plot.verdict === "AMBER") &&
            !plot.removedFromShipment &&
            !isBatchApproved && (
              <button
                type="button"
                disabled={actionBusy}
                onClick={async () => {
                  setActionBusy(true);
                  setActionError(null);
                  try {
                    await onRemoveFromShipment(plot.id);
                    onClose();
                  } catch (err) {
                    setActionError(
                      err instanceof Error ? err.message : "Could not remove plot from shipment.",
                    );
                  } finally {
                    setActionBusy(false);
                  }
                }}
                className="inline-flex min-h-[48px] items-center gap-2 rounded-[6px] border border-block-border bg-block-bg px-4 text-sm font-medium text-block-ink hover:bg-surface disabled:opacity-60"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                <span>{actionBusy ? "Removing..." : "Remove from this shipment"}</span>
              </button>
            )}

          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-[48px] items-center rounded-[6px] border border-border bg-surface px-4 text-sm font-medium text-ink-primary hover:bg-surface-subtle"
          >
            Close
          </button>
        </div>
      </div>
    </Modal>
  );
}
