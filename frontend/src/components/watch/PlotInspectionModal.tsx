"use client";

import { useState } from "react";
import {
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Satellite,
  Trash2,
} from "lucide-react";
import { BRAND } from "@/config/brand";
import type { WatchPlotRecord } from "@/lib/sampleWatchData";
import Modal from "@/components/ui/Modal";
import StatusBadge from "@/components/ui/StatusBadge";

interface PlotInspectionModalProps {
  plot: WatchPlotRecord | null;
  onClose: () => void;
  onConfirmReplanting: (plotId: string) => void;
  onRemoveFromShipment: (plotId: string) => void;
}

export default function PlotInspectionModal({
  plot,
  onClose,
  onConfirmReplanting,
  onRemoveFromShipment,
}: PlotInspectionModalProps) {
  const [traceOpen, setTraceOpen] = useState(false);
  const [photoNote, setPhotoNote] = useState<string | null>(null);

  if (!plot) return null;

  const effectiveVerdict =
    plot.replantingConfirmed && plot.verdict === "AMBER" ? "GREEN" : plot.verdict;

  function handleFieldPhotoPreview(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setPhotoNote(
      `RAM-only field photo selected (${file.name}). Live canopy observation runs in Milestone #10; final approval remains human-controlled.`,
    );
    event.target.value = "";
  }

  return (
    <Modal
      open={Boolean(plot)}
      onClose={onClose}
      title={`${plot.plotRef} - ${plot.gnDivision}, ${plot.district}`}
      subtitle={`Rule: ${plot.verdictRuleId} | Sample record preview`}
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
            <div className="flex h-28 flex-col items-center justify-center gap-1.5 rounded-[6px] border border-border bg-surface-subtle p-3 text-center text-xs text-ink-secondary">
              <Satellite className="h-4 w-4 text-brand" aria-hidden="true" />
              <span>
                {plot.baseline2020Forest
                  ? "2020 natural forest cover detected in baseline"
                  : "Non-forest rubber land in Dec 2020 baseline"}
              </span>
            </div>
          </div>

          <div className="flex flex-col gap-2 rounded-[8px] border border-border bg-surface p-3.5">
            <div className="flex items-center justify-between text-xs font-medium text-ink-primary">
              <span>Recent 6-month composite</span>
              <span className="tabular-nums text-ink-muted">
                Loss: {plot.post2020LossHa.toFixed(2)} ha
              </span>
            </div>
            <div className="flex h-28 flex-col items-center justify-center gap-1.5 rounded-[6px] border border-border bg-surface-subtle p-3 text-center text-xs text-ink-secondary">
              <Satellite className="h-4 w-4 text-atlas" aria-hidden="true" />
              <span>
                {plot.post2020LossHa > 0
                  ? `${plot.post2020LossHa.toFixed(2)} ha canopy change (${plot.lossYear ?? "post-2020"})`
                  : "Zero post-2020 canopy clearing detected"}
              </span>
            </div>
          </div>
        </div>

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
              {plot.gnDivision}, {plot.dsDivision}
            </span>
          </div>
        </div>

        {plot.verdict === "AMBER" && (
          <div className="flex flex-col gap-2 rounded-[8px] border border-review-border bg-review-bg p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-review-ink">
                Optional RAM-only field/drone canopy photo note
              </span>
              <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-[6px] border border-border-strong bg-surface px-3 text-xs font-medium text-ink-primary hover:bg-surface-subtle">
                <Camera className="h-3.5 w-3.5 text-atlas" aria-hidden="true" />
                <span>Attach canopy photo</span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handleFieldPhotoPreview}
                  className="sr-only"
                />
              </label>
            </div>
            {photoNote && <p className="text-xs text-ink-secondary">{photoNote}</p>}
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

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-3">
          {plot.verdict === "AMBER" && !plot.replantingConfirmed && (
            <button
              type="button"
              onClick={() => {
                onConfirmReplanting(plot.id);
                onClose();
              }}
              className="inline-flex min-h-[48px] items-center gap-2 rounded-[6px] bg-brand px-4 text-sm font-medium text-white hover:bg-brand-hover"
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              <span>Confirm: this is replanting</span>
            </button>
          )}

          {(plot.verdict === "RED" || plot.verdict === "AMBER") && !plot.removedFromShipment && (
            <button
              type="button"
              onClick={() => {
                onRemoveFromShipment(plot.id);
                onClose();
              }}
              className="inline-flex min-h-[48px] items-center gap-2 rounded-[6px] border border-block-border bg-block-bg px-4 text-sm font-medium text-block-ink hover:bg-surface"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              <span>Remove from this shipment</span>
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
