"use client";

import { useEffect, useRef, useState, type DragEvent } from "react";
import {
  CheckCircle,
  DownloadSimple,
  FileCode,
  FileCsv,
  MapPinSimpleArea,
  Plant,
  TreeEvergreen,
  UploadSimple,
  X,
} from "@phosphor-icons/react";
import { BRAND } from "@/config/brand";
import { IconButton } from "@/components/kit/Button";
import { SegmentedControl } from "@/components/kit/SegmentedControl";
import { useToast } from "@/components/kit/ToastProvider";
import {
  buildSamplePlotsCsv,
  createIdempotencyKey,
  mergeSupplierBatchFiles,
  parseFileToFeatures,
  SAMPLE_CSV_COLUMNS,
} from "@/lib/batchUpload";
import { buildPointGeometry } from "@/lib/geo";
import { downloadBlobFile } from "@/lib/landReport";
import {
  SAMPLE_WATCH_SCENARIOS,
  type SampleScenarioId,
  } from "@/lib/sampleWatchData";
import type {
  AtlasDraftPlotRow,
  AtlasDraftPlotsReview,
  BatchAuditRequestPayload,
} from "@/lib/api";

interface PendingUploadFile {
  file: File;
  plotCount: number;
}

interface UploadPlotsModalProps {
  open: boolean;
  firstVisit: boolean;
  isOffline?: boolean;
  hasActiveGroup: boolean;
  isCurrentGroupLocked: boolean;
  currentGroupPlotCount: number;
  currentGroupHsCode: string;
  currentGroupPct: number;
  isProcessing: boolean;
  completedPlots: number;
  totalPlots: number;
  draftReview?: AtlasDraftPlotsReview | null;
  onClearDraftReview?: () => void;
  onClose: () => void;
  onStartNewGroupAudit: (payload: BatchAuditRequestPayload) => Promise<void>;
  onAppendToCurrentGroup: (
    plotsGeojson: BatchAuditRequestPayload["plots_geojson"],
  ) => Promise<void>;
  onAddOneByOne: (createNewFirst: boolean) => void;
  onLoadSample: (id: SampleScenarioId) => Promise<void>;
}

const PROCESSING_STEPS = [
  "Reading plot boundaries",
  "Finding villages",
  "Checking protected forests",
  "Comparing 2020 with today",
];

export default function UploadPlotsModal({
  open,
  firstVisit,
  isOffline: isOfflineProp,
  hasActiveGroup,
  isCurrentGroupLocked,
  currentGroupPlotCount,
  currentGroupHsCode,
  currentGroupPct,
  isProcessing,
  completedPlots,
  totalPlots,
  draftReview = null,
  onClearDraftReview,
  onClose,
  onStartNewGroupAudit,
  onAppendToCurrentGroup,
  onAddOneByOne,
  onLoadSample,
}: UploadPlotsModalProps) {
  const { showToast } = useToast();
  const [navOffline, setNavOffline] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    setNavOffline(!window.navigator.onLine);
    const onOnline = () => setNavOffline(false);
    const onOffline = () => setNavOffline(true);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  const isOffline = Boolean(isOfflineProp ?? navOffline);
  const [target, setTarget] = useState<"this" | "new">(
    firstVisit || isOffline || !hasActiveGroup || isCurrentGroupLocked ? "new" : "this",
  );
  const [newGroupName, setNewGroupName] = useState("");
  const [newNameBad, setNewNameBad] = useState(false);
  const [pendingFiles, setPendingFiles] = useState<PendingUploadFile[]>([]);
  const [draftRows, setDraftRows] = useState<AtlasDraftPlotRow[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setTarget(
      firstVisit || isOffline || !hasActiveGroup || isCurrentGroupLocked ? "new" : "this",
    );
    setNewNameBad(false);
    setErrorMsg(null);
    setDraftRows(draftReview?.plots ? draftReview.plots.map((r) => ({ ...r })) : []);
  }, [open, firstVisit, isOffline, hasActiveGroup, isCurrentGroupLocked, draftReview]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !isProcessing && !submitting) {
        onClose();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, isProcessing, submitting, onClose]);

  if (!open) return null;

  const totalPendingPlots = pendingFiles.reduce((sum, item) => sum + item.plotCount, 0);
  const showProgress = isProcessing || submitting;
  const pct =
    totalPlots > 0
      ? Math.min(100, Math.round((completedPlots / totalPlots) * 100))
      : submitting
        ? 15
        : 0;

  async function addFilesList(fileList: FileList | File[]) {
    setErrorMsg(null);
    const additions: PendingUploadFile[] = [];
    for (const file of Array.from(fileList)) {
      try {
        const feats = await parseFileToFeatures(file);
        additions.push({ file, plotCount: feats.length });
      } catch (err) {
        setErrorMsg(
          err instanceof Error ? err.message : `Could not read ${file.name}.`,
        );
      }
    }
    if (additions.length > 0) {
      setPendingFiles((prev) => [...prev, ...additions]);
    }
  }

  async function handleConfirmDraftRows() {
    if (draftRows.length === 0) return;
    setErrorMsg(null);
    const useNewGroup =
      target === "new" || isOffline || !hasActiveGroup || isCurrentGroupLocked;
    if (useNewGroup && !newGroupName.trim()) {
      setNewNameBad(true);
      return;
    }
    setNewNameBad(false);
    setSubmitting(true);
    try {
      const features = draftRows.map((row, idx) => ({
        type: "Feature" as const,
        properties: {
          plot_id: `draft-${idx + 1}`,
          plot_ref: row.plot_ref || `LIST-${String(idx + 1).padStart(3, "0")}`,
          owner_name: row.owner_name || "Unnamed grower",
          declared_area_ha: Math.max(0.1, Number(row.area_ha) || 1.0),
          deed_district: row.district || null,
          deed_gn: row.gn_division || null,
          permit_code: row.permit_code || null,
          legality_tier: row.legality_tier || 2,
          country_iso: "LK",
        },
        geometry: buildPointGeometry(Number(row.lon), Number(row.lat)),
      }));
      const fc = { type: "FeatureCollection" as const, features };
      if (useNewGroup) {
        await onStartNewGroupAudit({
          idempotency_key: createIdempotencyKey("draft-list"),
          label: newGroupName.trim(),
          is_sample: false,
          plots_geojson: fc,
          hs_code: currentGroupHsCode || "4001",
          net_mass_kg: Math.max(1000, features.length * 1000),
          commodity_content_ratio: Math.min(1, Math.max(0.01, (currentGroupPct || 100) / 100)),
          harvest_days: 365,
          supplementary_unit_value: null,
        });
      } else {
        await onAppendToCurrentGroup(fc);
      }
      setDraftRows([]);
      onClearDraftReview?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not import drafted plots.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmitUpload() {
    setErrorMsg(null);
    const useNewGroup =
      target === "new" || isOffline || !hasActiveGroup || isCurrentGroupLocked;
    if (useNewGroup && !newGroupName.trim()) {
      setNewNameBad(true);
      return;
    }
    setNewNameBad(false);

    const remainingCapacity = useNewGroup
      ? 50
      : Math.max(0, 50 - currentGroupPlotCount);

    setSubmitting(true);
    try {
      const merged = await mergeSupplierBatchFiles(
        pendingFiles.map((p) => p.file),
        {
          label: useNewGroup ? newGroupName.trim() : undefined,
          hsCode: currentGroupHsCode || "4001",
          naturalRubberPct: currentGroupPct || 100,
          maxTotalPlots: remainingCapacity,
        },
      );
      if (useNewGroup) {
        await onStartNewGroupAudit(merged.payload);
      } else {
        await onAppendToCurrentGroup(merged.payload.plots_geojson);
      }
      setPendingFiles([]);
      setNewGroupName("");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setSubmitting(false);
    }
  }

  function handleDownloadSampleCsv() {
    const brandSlug = BRAND.appName.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    downloadBlobFile(buildSamplePlotsCsv(), `${brandSlug}-sample-plots.csv`, "text/csv;charset=utf-8");
    showToast("Sample CSV downloaded", "check-circle");
  }

  function handleDrop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault();
    setDragOver(false);
    if (event.dataTransfer.files?.length) {
      void addFilesList(event.dataTransfer.files);
    }
  }

  return (
    <div
      className="empty on"
      role="dialog"
      aria-modal="true"
      aria-labelledby="upload-modal-title"
    >
      <div className="panel">
        <div className="flex items-start gap-3.5">
          <div className="flex-1">
            <h2 id="upload-modal-title" className="h-l text-[26px]">
              {firstVisit ? "Start checking your rubber supply" : "Upload plots"}
            </h2>
            <p className="lead mt-1.5 text-[15px]">
              {firstVisit
                ? "Create a group for a shipment, an audit or a watchlist, then add your supplier plots. Every plot is checked against forest maps from 2020 and today, and against protected forests."
                : "Every plot is checked against forest maps from 2020 and today, and against protected forests."}
            </p>
          </div>
          {!isProcessing ? (
            <IconButton flat onClick={onClose} aria-label="Close">
              <X size={18} weight="light" aria-hidden="true" />
            </IconButton>
          ) : null}
        </div>

        {!showProgress && draftReview && draftRows.length > 0 ? (
          <div className="grid gap-3.5">
            <div className="rounded-[12px] bg-[var(--review-bg)] px-3 py-2 text-xs text-[var(--review)]">
              <b>Review extracted plots ({draftRows.length})</b>. Nothing is saved until you review and confirm.
            </div>
            <div className="flist max-h-[260px] overflow-auto">
              {draftRows.map((row, idx) => (
                <div key={`${row.plot_ref}-${idx}`} className="fi flex-wrap gap-2">
                  <span className="font-semibold">{row.plot_ref}</span>
                  <span className="small">{row.owner_name}</span>
                  <span className="small num">
                    {row.lat.toFixed(4)}, {row.lon.toFixed(4)} | {Number(row.area_ha).toFixed(2)} ha
                  </span>
                  <span className="grow" />
                  <IconButton
                    flat
                    sm
                    aria-label={`Remove ${row.plot_ref}`}
                    onClick={() =>
                      setDraftRows((prev) => prev.filter((_, i) => i !== idx))
                    }
                  >
                    <X size={15} weight="light" aria-hidden="true" />
                  </IconButton>
                </div>
              ))}
            </div>
            {errorMsg ? (
              <p role="alert" className="text-xs font-medium text-[var(--block)]">
                {errorMsg}
              </p>
            ) : null}
            <div className="upfoot">
              <span className="label">Add to</span>
              <SegmentedControl
                ariaLabel="Draft review destination"
                value={target}
                onChange={(val) => {
                  if (val === "this" && (isOffline || !hasActiveGroup || isCurrentGroupLocked)) {
                    return;
                  }
                  setTarget(val);
                  setNewNameBad(false);
                }}
                options={[
                  { value: "this", label: "This group" },
                  { value: "new", label: "A new group" },
                ]}
              />
              {target === "new" ? (
                <label
                  className={`input h-[42px] min-w-[200px] flex-1 ${newNameBad ? "bad" : ""}`}
                >
                  <input
                    value={newGroupName}
                    onChange={(e) => {
                      setNewGroupName(e.target.value);
                      setNewNameBad(false);
                    }}
                    placeholder="Name it, e.g. Supplier List Dec 2026"
                    aria-label="New group name"
                  />
                </label>
              ) : null}
              <span className="flex-1" />
              <button
                type="button"
                className="btn btn-line"
                disabled={submitting}
                onClick={() => {
                  setDraftRows([]);
                  onClearDraftReview?.();
                  onClose();
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-lime"
                disabled={draftRows.length === 0 || submitting}
                onClick={() => void handleConfirmDraftRows()}
              >
                Confirm & check {draftRows.length} plots
              </button>
            </div>
          </div>
        ) : !showProgress ? (
          <div className="grid gap-3.5">
            <label
              className={`drop ${dragOver ? "over" : ""}`}
              onDragEnter={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={(e) => {
                e.preventDefault();
                setDragOver(false);
              }}
              onDrop={handleDrop}
            >
              <UploadSimple
                size={40}
                weight="light"
                className="text-[var(--forest-3)]"
                aria-hidden="true"
              />
              <b>Drop files here, or choose them</b>
              <span className="small">
                A CSV, a GeoJSON with many plots, or many farmer GeoJSON files at once. They&apos;re merged into one group.
              </span>
              <input
                ref={fileInputRef}
                type="file"
                accept=".geojson,.json,.csv"
                multiple
                hidden
                onChange={(e) => {
                  if (e.target.files?.length) {
                    void addFilesList(e.target.files);
                  }
                  e.target.value = "";
                }}
              />
            </label>

            <div className="tmpl">
              <FileCsv size={18} weight="light" aria-hidden="true" />
              <span>Need a template?</span>
              <button
                type="button"
                className="link-btn"
                onClick={handleDownloadSampleCsv}
              >
                <DownloadSimple size={15} weight="light" aria-hidden="true" />
                <span>Download sample CSV</span>
              </button>
              <details className="cols">
                <summary>Which columns?</summary>
                <span className="small">
                  {SAMPLE_CSV_COLUMNS.join(", ")}. For plots over 4 ha, add a polygon column
                  (WKT POLYGON((lon lat, ...)), GeoJSON/JSON ring, or semicolon lat,lon pairs),
                  or repeat the same plot_ref across 3 or more rows (optional vertex_order).
                </span>
              </details>
            </div>

            {pendingFiles.length > 0 ? (
              <div className="flist">
                {pendingFiles.map((item, idx) => (
                  <div key={`${item.file.name}-${idx}`} className="fi">
                    {item.file.name.toLowerCase().endsWith(".csv") ? (
                      <FileCsv size={20} weight="light" aria-hidden="true" />
                    ) : (
                      <FileCode size={20} weight="light" aria-hidden="true" />
                    )}
                    <span className="grow">{item.file.name}</span>
                    <span className="small">
                      {item.plotCount} {item.plotCount === 1 ? "plot" : "plots"}
                    </span>
                    <IconButton
                      flat
                      sm
                      aria-label={`Remove ${item.file.name}`}
                      onClick={() =>
                        setPendingFiles((prev) => prev.filter((_, i) => i !== idx))
                      }
                    >
                      <X size={15} weight="light" aria-hidden="true" />
                    </IconButton>
                  </div>
                ))}
                <div className="small px-1 py-0.5">
                  {pendingFiles.length} {pendingFiles.length === 1 ? "file" : "files"} | {totalPendingPlots} plots, merged into one group
                </div>
              </div>
            ) : null}

            {errorMsg ? (
              <p role="alert" className="text-xs font-medium text-[var(--block)]">
                {errorMsg}
              </p>
            ) : null}

            <div className="upfoot">
              <span className="label">Add to</span>
              <SegmentedControl
                ariaLabel="Upload destination"
                value={target}
                onChange={(val) => {
                  if (val === "this" && (isOffline || !hasActiveGroup || isCurrentGroupLocked)) {
                    showToast(
                      isOffline
                        ? "You are offline. Uploads start a new group when reconnected."
                        : isCurrentGroupLocked
                          ? "Approved groups are locked. Upload into a new group instead."
                          : "Create a new group first.",
                      "info",
                    );
                    return;
                  }
                  setTarget(val);
                  setNewNameBad(false);
                }}
                options={[
                  { value: "this", label: "This group" },
                  { value: "new", label: "A new group" },
                ]}
              />
              {target === "new" ? (
                <label
                  className={`input h-[42px] min-w-[200px] flex-1 ${newNameBad ? "bad" : ""}`}
                >
                  <input
                    value={newGroupName}
                    onChange={(e) => {
                      setNewGroupName(e.target.value);
                      setNewNameBad(false);
                    }}
                    placeholder="Name it, e.g. Dec 2026 Shipment #15"
                    aria-label="New group name"
                  />
                </label>
              ) : null}
              <span className="flex-1" />
              <button
                type="button"
                className="btn btn-lime"
                disabled={pendingFiles.length === 0 || submitting}
                onClick={() => void handleSubmitUpload()}
              >
                {pendingFiles.length > 0
                  ? `Check ${totalPendingPlots} ${totalPendingPlots === 1 ? "plot" : "plots"}`
                  : "Check plots"}
              </button>
            </div>

            <div className="orline">or</div>

            <div className="upact">
              <button
                type="button"
                className="btn btn-line"
                onClick={() => {
                  const createNew =
                    target === "new" || isOffline || !hasActiveGroup || isCurrentGroupLocked;
                  onClose();
                  onAddOneByOne(createNew);
                }}
              >
                <MapPinSimpleArea size={18} weight="light" aria-hidden="true" />
                <span>Add plots one by one</span>
              </button>
            </div>

            <div>
              <div className="label mb-2">Or explore a sample group</div>
              <div className="samples">
                <button
                  type="button"
                  className="sample"
                  onClick={() => void onLoadSample("rainforest")}
                >
                  <TreeEvergreen
                    size={24}
                    weight="light"
                    className="text-[var(--forest-3)]"
                    aria-hidden="true"
                  />
                  <b>{SAMPLE_WATCH_SCENARIOS.rainforest.batchLabel}</b>
                  <span className="small">
                    3 plots, including one inside Sinharaja and one 1.8 km away.
                  </span>
                </button>
                <button
                  type="button"
                  className="sample"
                  onClick={() => void onLoadSample("replanted")}
                >
                  <Plant
                    size={24}
                    weight="light"
                    className="text-[var(--forest-3)]"
                    aria-hidden="true"
                  />
                  <b>{SAMPLE_WATCH_SCENARIOS.replanted.batchLabel}</b>
                  <span className="small">
                    2 plots with normal rubber replanting, flagged for a quick review.
                  </span>
                </button>
                <button
                  type="button"
                  className="sample"
                  onClick={() => void onLoadSample("clean")}
                >
                  <CheckCircle
                    size={24}
                    weight="light"
                    className="text-[var(--forest-3)]"
                    aria-hidden="true"
                  />
                  <b>{SAMPLE_WATCH_SCENARIOS.clean.batchLabel}</b>
                  <span className="small">
                    3 verified pre-2020 smallholder plots ready for EU sign-off.
                  </span>
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="progress on">
            <div className="flex justify-between">
              <b>
                Checking {Math.min(Math.max(1, completedPlots), Math.max(1, totalPlots))} of{" "}
                {Math.max(1, totalPlots)} plots
              </b>
              <span className="small num">{pct}%</span>
            </div>
            <div className="pbar">
              <i style={{ width: `${pct}%` }} />
            </div>
            <div className="steps-live">
              {PROCESSING_STEPS.map((label, idx) => (
                <div key={label} style={{ opacity: pct >= idx * 25 ? 1 : 0.45 }}>
                  <CheckCircle
                    size={15}
                    weight="fill"
                    className="ph-fill shrink-0"
                    aria-hidden="true"
                  />
                  <span>{label}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
