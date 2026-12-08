"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Compass,
  Download,
  FileCheck2,
  FileUp,
  Lock,
  LogOut,
  Map as MapIcon,
  MessageSquareShare,
  Printer,
  Radar,
  Scale,
  Search,
  ShieldAlert,
  Sparkles,
  Trash2,
} from "lucide-react";
import { BRAND } from "@/config/brand";
import {
  assistWithAtlas,
  bootstrapWorkspace,
  exportBatchDossier,
  exportBatchTraces,
  fetchBatchReserves,
  fetchBatchStatus,
  fetchWorkspaceLedger,
  inspectPlotFieldPhoto,
  listWorkspaceBatches,
  resetWorkspaceDrafts,
  resolveBatchPlot,
  runWatchdogSweep,
  signOffBatch,
  startBatchAudit,
  updateBatchCustoms,
  type AnnualLedgerEntry,
  type BatchSummaryItem,
  type PhotoInspectionResponse,
  type ReserveFeatureCollection,
  type WatchdogAlertItem,
  type WorkspaceOrgType,
  type WorkspaceProfile,
} from "@/lib/api";
import {
  buildSampleBatchAuditRequest,
  mapBatchStatusToViewModel,
  parseSupplierBatchFile,
  type WatchBatchView,
} from "@/lib/batchUpload";
import {
  getCurrentIdToken,
  signOutUser,
  subscribeAuthState,
  type AuthSessionUser,
} from "@/lib/firebaseAuth";
import { buildAtlasHistoryPayload } from "@/lib/atlasFormatting";
import {
  BOM_PRESETS,
  deriveWatchdogAlerts,
  SAMPLE_RESERVES,
  SAMPLE_WATCH_SCENARIOS,
  type SampleScenarioId,
  type WatchPlotRecord,
} from "@/lib/sampleWatchData";
import type { AtlasChatTurn } from "@/components/ui/AtlasMessageThread";
import AssistantInspectorRail from "@/components/watch/AssistantInspectorRail";
import PlotInspectionModal from "@/components/watch/PlotInspectionModal";
import WatchAuthGate from "@/components/watch/WatchAuthGate";
import Modal from "@/components/ui/Modal";
import StatusBadge from "@/components/ui/StatusBadge";

const WatchForestMap = dynamic(() => import("@/components/watch/WatchForestMap"), {
  ssr: false,
  loading: () => (
    <div className="flex h-[340px] items-center justify-center rounded-[8px] border border-border bg-surface-subtle text-sm text-ink-secondary sm:h-[420px]">
      Loading forest satellite map...
    </div>
  ),
});

type WatchTab = "forest_map" | "volume_checks" | "traces_export";
type PlotFilter = "ALL" | "GREEN" | "AMBER" | "RED" | "BUFFER_3KM";

function effectiveVerdict(plot: WatchPlotRecord) {
  if (plot.replantingConfirmed && plot.verdict === "AMBER") return "GREEN" as const;
  return plot.verdict;
}

function downloadJsonFile(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function localScenarioToView(id: SampleScenarioId): WatchBatchView {
  const template = SAMPLE_WATCH_SCENARIOS[id];
  const plots = template.plots.map((p) => ({ ...p }));
  let greenHa = 0;
  let clearingHa = 0;
  let unresolvedRed = 0;
  let unresolvedAmber = 0;
  let totalHa = 0;
  for (const p of plots) {
    totalHa += p.areaHa;
    if (p.verdict === "GREEN") greenHa += p.areaHa;
    if (p.verdict === "RED") {
      unresolvedRed += 1;
      clearingHa += p.post2020LossHa > 0 ? p.post2020LossHa : p.areaHa;
    }
    if (p.verdict === "AMBER") {
      unresolvedAmber += 1;
      if (p.post2020LossHa > 0) clearingHa += p.post2020LossHa;
    }
  }
  return {
    id: template.id,
    batchLabel: template.batchLabel,
    status: "READY",
    isSample: true,
    isBackendSynced: false,
    hsCode: template.hsCode,
    naturalRubberPct: template.naturalRubberPct,
    netMassKg: template.netMassKg,
    harvestDays: template.harvestDays,
    narUnits: template.narUnits,
    completedPlots: plots.length,
    totalPlots: plots.length,
    progressPct: 100,
    signedByName: null,
    signedAt: null,
    dossierSha256: null,
    errorMessage: null,
    kpis: {
      forest_free_verified_ha: Math.round(greenHa * 100) / 100,
      forest_clearing_found_ha: Math.round(clearingHa * 100) / 100,
      farmers_kept_selling: 0,
      replanting_pending_review: unresolvedAmber,
      nearest_flagged_reserve_km: null,
      nearest_flagged_reserve_name: null,
      unresolved_red_count: unresolvedRed,
      unresolved_amber_count: unresolvedAmber,
      active_plot_count: plots.length,
      total_active_area_ha: Math.round(totalHa * 100) / 100,
    },
    integrityIssues: [],
    volumeCheck: null,
    plots,
  };
}

export default function SupplyWatchClient() {
  const [activeTab, setActiveTab] = useState<WatchTab>("forest_map");
  const [batch, setBatch] = useState<WatchBatchView | null>(null);
  const [workspaceBatches, setWorkspaceBatches] = useState<BatchSummaryItem[]>([]);
  const [reservesGeoJson, setReservesGeoJson] = useState<ReserveFeatureCollection>(SAMPLE_RESERVES);
  const [ledgerEntries, setLedgerEntries] = useState<AnnualLedgerEntry[]>([]);
  const [ledgerYear, setLedgerYear] = useState<number>(new Date().getUTCFullYear());

  const [signedOfficerName, setSignedOfficerName] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [plotFilter, setPlotFilter] = useState<PlotFilter>("ALL");
  const [selectedPlot, setSelectedPlot] = useState<WatchPlotRecord | null>(null);

  const [commandInput, setCommandInput] = useState("");
  const [railComposerInput, setRailComposerInput] = useState("");
  const [railOpen, setRailOpen] = useState(false);
  const [railTurns, setRailTurns] = useState<AtlasChatTurn[]>([]);
  const [railLoading, setRailLoading] = useState(false);
  const railTurnSeqRef = useRef(0);

  const [alertsExpanded, setAlertsExpanded] = useState(false);
  const [watchdogLoading, setWatchdogLoading] = useState(false);
  const [watchdogAlerts, setWatchdogAlerts] = useState<WatchdogAlertItem[] | null>(null);
  const [watchdogError, setWatchdogError] = useState<string | null>(null);

  const [batchBusy, setBatchBusy] = useState(false);
  const [customsSaving, setCustomsSaving] = useState(false);
  const [signOffBusy, setSignOffBusy] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [resetModalOpen, setResetModalOpen] = useState(false);

  const [authUser, setAuthUser] = useState<AuthSessionUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [workspaceProfile, setWorkspaceProfile] = useState<WorkspaceProfile | null>(null);
  const [workspaceNotice, setWorkspaceNotice] = useState<string | null>(null);
  const pendingBootstrapRef = useRef<{ org_name?: string; org_type?: WorkspaceOrgType } | null>(
    null,
  );

  const [selectedBomId, setSelectedBomId] = useState("hs4001-dry");
  const [customsOpen, setCustomsOpen] = useState(true);
  const [attestIdChecked, setAttestIdChecked] = useState(false);
  const [attestPermitChecked, setAttestPermitChecked] = useState(false);
  const [attestEudrChecked, setAttestEudrChecked] = useState(false);
  const [signOffError, setSignOffError] = useState<string | null>(null);

  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => stopPolling();
  }, [stopPolling]);

  useEffect(() => {
    const unsubscribe = subscribeAuthState((user) => {
      setAuthUser(user);
      setAuthLoading(false);
    });
    return () => unsubscribe();
  }, []);

  const syncBomSelection = useCallback((view: WatchBatchView) => {
    const match = BOM_PRESETS.find(
      (b) => b.hsCode === view.hsCode && b.defaultPct === view.naturalRubberPct,
    ) ?? BOM_PRESETS.find((b) => b.hsCode === view.hsCode);
    if (match) {
      setSelectedBomId(match.id);
    }
  }, []);

  const loadBatchById = useCallback(
    async (idToken: string, batchId: string, wasPolling = false) => {
      stopPolling();
      const statusRes = await fetchBatchStatus(idToken, batchId);
      const view = mapBatchStatusToViewModel(statusRes);
      setBatch(view);
      syncBomSelection(view);

      if (statusRes.status === "PROCESSING") {
        pollTimerRef.current = setTimeout(() => {
          void (async () => {
            try {
              const latestToken = await getCurrentIdToken();
              if (latestToken) {
                await loadBatchById(latestToken, batchId, true);
              }
            } catch {
              // Stop polling quietly on transient disconnect.
            }
          })();
        }, 750);
        return;
      }

      if (wasPolling) {
        try {
          const refreshed = await listWorkspaceBatches(idToken, 25, 0);
          setWorkspaceBatches(refreshed);
        } catch {
          // Non-blocking list refresh.
        }
      }

      try {
        const reserves = await fetchBatchReserves(idToken, batchId);
        if (reserves.features.length > 0) {
          setReservesGeoJson(reserves);
        } else {
          setReservesGeoJson(SAMPLE_RESERVES);
        }
      } catch {
        setReservesGeoJson(SAMPLE_RESERVES);
      }
    },
    [stopPolling, syncBomSelection],
  );

  const refreshWorkspaceSummary = useCallback(async (idToken: string) => {
    const [batchesList, ledgerRes] = await Promise.all([
      listWorkspaceBatches(idToken, 25, 0),
      fetchWorkspaceLedger(idToken),
    ]);
    setWorkspaceBatches(batchesList);
    setLedgerEntries(ledgerRes.entries);
    setLedgerYear(ledgerRes.year);
    return batchesList;
  }, []);

  useEffect(() => {
    if (!authUser) {
      stopPolling();
      setWorkspaceProfile(null);
      setWorkspaceNotice(null);
      setBatch(null);
      setWorkspaceBatches([]);
      setLedgerEntries([]);
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const idToken = await getCurrentIdToken();
        if (!idToken || cancelled) return;
        const pending = pendingBootstrapRef.current ?? undefined;
        pendingBootstrapRef.current = null;
        const res = await bootstrapWorkspace(idToken, pending);
        if (cancelled) return;
        setWorkspaceProfile(res.workspace);
        setWorkspaceNotice(null);

        const batchesList = await refreshWorkspaceSummary(idToken);
        if (cancelled) return;
        if (batchesList.length > 0) {
          await loadBatchById(idToken, batchesList[0].batch_id);
        }
      } catch {
        if (!cancelled) {
          setWorkspaceNotice(
            "Signed in with Firebase. Backend workspace sync will retry automatically when API is reachable.",
          );
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [authUser, loadBatchById, refreshWorkspaceSummary, stopPolling]);

  const isBatchApproved = batch?.status === "APPROVED";

  const activePlots = useMemo(
    () => (batch ? batch.plots.filter((p) => !p.removedFromShipment) : []),
    [batch],
  );

  const metrics = useMemo(() => {
    if (batch?.kpis && batch.isBackendSynced) {
      return {
        greenHa: batch.kpis.forest_free_verified_ha,
        clearingHa: batch.kpis.forest_clearing_found_ha,
        replantingKept: batch.kpis.farmers_kept_selling,
        nearestFlaggedKm: batch.kpis.nearest_flagged_reserve_km,
        nearestFlaggedName: batch.kpis.nearest_flagged_reserve_name,
      };
    }
    let greenHa = 0;
    let clearingHa = 0;
    let replantingKept = 0;
    let nearestFlaggedKm: number | null = null;
    let nearestFlaggedName: string | null = null;
    for (const p of activePlots) {
      const v = effectiveVerdict(p);
      if (v === "GREEN") greenHa += p.areaHa;
      if (v === "RED" || (p.post2020LossHa > 0 && !p.replantingConfirmed)) {
        clearingHa += p.post2020LossHa > 0 ? p.post2020LossHa : p.areaHa;
      }
      if (p.replantingConfirmed) replantingKept += 1;
      if ((v !== "GREEN" || p.wdpaOverlap) && (nearestFlaggedKm === null || p.nearestReserveKm < nearestFlaggedKm)) {
        nearestFlaggedKm = p.nearestReserveKm;
        nearestFlaggedName = p.nearestReserveName;
      }
    }
    return {
      greenHa,
      clearingHa,
      replantingKept,
      nearestFlaggedKm,
      nearestFlaggedName,
    };
  }, [activePlots, batch]);

  const displayedAlerts = useMemo(() => {
    if (watchdogAlerts !== null) return watchdogAlerts;
    if (!batch) return [];
    return deriveWatchdogAlerts(batch.plots).map((a) => ({
      alert_id: a.id,
      batch_id: batch.id,
      batch_label: batch.batchLabel,
      plot_id: a.id,
      plot_ref: a.plotRef,
      severity: a.severity,
      district: a.district,
      gn_division: a.gnDivision,
      wdpa_overlap: a.severity === "RED",
      nearest_reserve_name: a.nearestReserveName,
      nearest_reserve_km: a.nearestReserveKm,
      post_2020_loss_ha: a.post2020LossHa,
      loss_year: null,
      summary: a.summary,
      wa_me_url: `https://wa.me/?text=${encodeURIComponent(
        `Forest Watch Alert (${a.severity}): ${a.summary} No farmer personal data included.`,
      )}`,
      anonymized_incident_card: {
        alert_id: a.id,
        severity: a.severity,
        district: a.district,
        gn_division: a.gnDivision,
        nearest_reserve_name: a.nearestReserveName,
        nearest_reserve_km: a.nearestReserveKm,
        post_2020_loss_ha: a.post2020LossHa,
        pii_redacted: true,
      },
    }));
  }, [batch, watchdogAlerts]);

  const filteredPlots = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activePlots.filter((plot) => {
      const v = effectiveVerdict(plot);
      if (plotFilter === "GREEN" && v !== "GREEN") return false;
      if (plotFilter === "AMBER" && v !== "AMBER") return false;
      if (plotFilter === "RED" && v !== "RED") return false;
      if (plotFilter === "BUFFER_3KM" && plot.nearestReserveKm > 3.0 && !plot.wdpaOverlap) {
        return false;
      }
      if (!q) return true;
      return (
        plot.plotRef.toLowerCase().includes(q) ||
        plot.district.toLowerCase().includes(q) ||
        plot.gnDivision.toLowerCase().includes(q) ||
        plot.farmerName.toLowerCase().includes(q) ||
        (plot.permitCode || "").toLowerCase().includes(q)
      );
    });
  }, [activePlots, plotFilter, searchQuery]);

  const activeBom = useMemo(
    () => BOM_PRESETS.find((b) => b.id === selectedBomId) ?? BOM_PRESETS[0],
    [selectedBomId],
  );

  const volumeStats = useMemo(() => {
    if (!batch) {
      return {
        totalHa: 0,
        impliedDryKg: 0,
        annualizedYield: 0,
        cumulativeYield: 0,
        priorApprovedKg: 0,
        zone: "GREEN" as const,
        exportBlocked: false,
        cumulativeReuseBlocked: false,
        narValid: true,
        message: "",
      };
    }
    if (batch.volumeCheck) {
      return {
        totalHa: batch.volumeCheck.total_area_ha,
        impliedDryKg: batch.volumeCheck.implied_dry_nr_kg,
        annualizedYield: batch.volumeCheck.annualized_yield_kg_ha_yr,
        cumulativeYield: batch.volumeCheck.effective_yield_kg_ha_yr,
        priorApprovedKg: batch.volumeCheck.prior_approved_dry_kg,
        zone: batch.volumeCheck.zone,
        exportBlocked: batch.volumeCheck.export_blocked,
        cumulativeReuseBlocked: batch.volumeCheck.cumulative_reuse_blocked,
        narValid: batch.volumeCheck.nar_check.valid,
        message: batch.volumeCheck.message,
      };
    }
    const totalHa = activePlots.reduce((sum, p) => sum + p.areaHa, 0);
    const ratio = Math.min(100, Math.max(1, batch.naturalRubberPct)) / 100;
    const impliedDryKg = batch.netMassKg * ratio;
    const yearFraction = Math.max(1, batch.harvestDays) / 365;
    const annualizedYield = totalHa > 0 ? impliedDryKg / (totalHa * yearFraction) : 0;
    const zone: "GREEN" | "AMBER" | "RED" =
      annualizedYield > 2500 ? "RED" : annualizedYield > 1500 ? "AMBER" : "GREEN";
    const narValid = !activeBom.requiresNar || Boolean(batch.narUnits && batch.narUnits > 0);
    return {
      totalHa,
      impliedDryKg,
      annualizedYield,
      cumulativeYield: annualizedYield,
      priorApprovedKg: 0,
      zone,
      exportBlocked: zone === "RED" || !narValid,
      cumulativeReuseBlocked: false,
      narValid,
      message: "",
    };
  }, [activeBom.requiresNar, activePlots, batch]);

  const unresolvedIssues = useMemo(
    () => activePlots.filter((p) => effectiveVerdict(p) !== "GREEN"),
    [activePlots],
  );

  async function submitBatchToBackend(
    payload: ReturnType<typeof buildSampleBatchAuditRequest>,
    fallbackScenarioId?: SampleScenarioId,
  ) {
    setBatchBusy(true);
    setUploadError(null);
    setUploadNotice(null);
    setSignOffError(null);
    setWatchdogAlerts(null);
    setPlotFilter("ALL");
    setSearchQuery("");

    try {
      const idToken = await getCurrentIdToken();
      if (!idToken) {
        throw new Error("Sign in to submit supplier batches.");
      }
      const accepted = await startBatchAudit(idToken, payload);
      await loadBatchById(idToken, accepted.batch_id);
      const list = await listWorkspaceBatches(idToken, 25, 0);
      setWorkspaceBatches(list);
      setAlertsExpanded(fallbackScenarioId === "rainforest");
      setUploadNotice(
        accepted.deduplicated
          ? "Loaded existing batch matching this upload key (idempotent retry)."
          : `Batch ${accepted.batch_id} submitted (${accepted.total_plots} plot(s)).`,
      );
    } catch (err) {
      if (fallbackScenarioId) {
        const localView = localScenarioToView(fallbackScenarioId);
        setBatch(localView);
        syncBomSelection(localView);
        setAlertsExpanded(fallbackScenarioId === "rainforest");
        setUploadNotice(
          "Loaded offline sample preview because the backend API is currently unreachable.",
        );
      } else {
        setUploadError(err instanceof Error ? err.message : "Failed to start batch audit.");
      }
    } finally {
      setBatchBusy(false);
    }
  }

  async function loadSampleScenario(id: SampleScenarioId) {
    setAttestIdChecked(false);
    setAttestPermitChecked(false);
    setAttestEudrChecked(false);
    const payload = buildSampleBatchAuditRequest(id);
    await submitBatchToBackend(payload, id);
  }

  async function handleSupplierFileUpload(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      setUploadError(null);
      const payload = await parseSupplierBatchFile(file, {
        hsCode: activeBom.hsCode,
        naturalRubberPct: activeBom.defaultPct,
      });
      setAttestIdChecked(false);
      setAttestPermitChecked(false);
      setAttestEudrChecked(false);
      await submitBatchToBackend(payload);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Could not parse supplier batch file.");
    }
  }

  async function handleConfirmReplanting(plotId: string) {
    if (!batch || isBatchApproved) return;
    if (!batch.isBackendSynced) {
      setBatch({
        ...batch,
        plots: batch.plots.map((p) =>
          p.id === plotId ? { ...p, replantingConfirmed: true } : p,
        ),
      });
      return;
    }
    const idToken = await getCurrentIdToken();
    if (!idToken) return;
    const updated = await resolveBatchPlot(idToken, batch.id, plotId, "CONFIRMED_REPLANTING");
    setBatch((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        kpis: updated.kpis,
        integrityIssues: updated.integrity_issues,
        volumeCheck: updated.volume_check,
        plots: prev.plots.map((p) =>
          p.id === plotId ? { ...p, replantingConfirmed: true } : p,
        ),
      };
    });
  }

  async function handleRemovePlot(plotId: string) {
    if (!batch || isBatchApproved) return;
    if (!batch.isBackendSynced) {
      setBatch({
        ...batch,
        plots: batch.plots.map((p) =>
          p.id === plotId ? { ...p, removedFromShipment: true } : p,
        ),
      });
      return;
    }
    const idToken = await getCurrentIdToken();
    if (!idToken) return;
    const updated = await resolveBatchPlot(idToken, batch.id, plotId, "REMOVED");
    setBatch((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        kpis: updated.kpis,
        integrityIssues: updated.integrity_issues,
        volumeCheck: updated.volume_check,
        plots: prev.plots.map((p) =>
          p.id === plotId ? { ...p, removedFromShipment: true } : p,
        ),
      };
    });
  }

  async function handleInspectFieldPhoto(
    plotId: string,
    file: File,
  ): Promise<PhotoInspectionResponse | null> {
    if (!batch || !batch.isBackendSynced) {
      return null;
    }
    const idToken = await getCurrentIdToken();
    if (!idToken) {
      throw new Error("Sign in to analyze field photos.");
    }
    const res = await inspectPlotFieldPhoto(idToken, batch.id, plotId, file, "en");
    setBatch((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        plots: prev.plots.map((p) =>
          p.id === plotId
            ? {
                ...p,
                photoObservationNote: res.observation_note,
                photoCanopyAssessment: res.canopy_assessment,
              }
            : p,
        ),
      };
    });
    return res;
  }

  async function handleRunWatchdogSweep() {
    if (!batch) return;
    if (!alertsExpanded) {
      setAlertsExpanded(true);
    }
    if (!batch.isBackendSynced) {
      return;
    }
    setWatchdogLoading(true);
    setWatchdogError(null);
    try {
      const idToken = await getCurrentIdToken();
      if (!idToken) return;
      const res = await runWatchdogSweep(idToken, batch.id);
      setWatchdogAlerts(res.alerts);
    } catch (err) {
      setWatchdogError(err instanceof Error ? err.message : "Watchdog sweep failed.");
    } finally {
      setWatchdogLoading(false);
    }
  }

  async function persistBatchCustoms(nextFields: {
    hsCode?: string;
    naturalRubberPct?: number;
    netMassKg?: number;
    harvestDays?: number;
    narUnits?: number | null;
  }) {
    if (!batch || isBatchApproved) return;
    const merged: WatchBatchView = {
      ...batch,
      hsCode: nextFields.hsCode ?? batch.hsCode,
      naturalRubberPct: nextFields.naturalRubberPct ?? batch.naturalRubberPct,
      netMassKg: nextFields.netMassKg ?? batch.netMassKg,
      harvestDays: nextFields.harvestDays ?? batch.harvestDays,
      narUnits:
        nextFields.narUnits !== undefined ? nextFields.narUnits : batch.narUnits,
    };
    setBatch(merged);
    if (!merged.isBackendSynced) return;

    setCustomsSaving(true);
    try {
      const idToken = await getCurrentIdToken();
      if (!idToken) return;
      const updated = await updateBatchCustoms(idToken, merged.id, {
        hs_code: merged.hsCode,
        net_mass_kg: Math.max(0.01, merged.netMassKg),
        commodity_content_ratio: Math.min(1, Math.max(0.01, merged.naturalRubberPct / 100)),
        harvest_days: Math.max(1, Math.min(366, merged.harvestDays)),
        supplementary_unit_value: merged.narUnits,
      });
      setBatch(mapBatchStatusToViewModel(updated));
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Failed to save customs parameters.");
    } finally {
      setCustomsSaving(false);
    }
  }

  function nextRailTurnId(prefix: string): string {
    railTurnSeqRef.current += 1;
    return `${prefix}-${railTurnSeqRef.current}`;
  }

  async function runAssistantCommand(
    rawQuery: string,
    focusPlotIdOrOptions?:
      | string
      | {
          focusPlotId?: string;
          attachment?: File | null;
          audioBlob?: Blob | null;
          audioMime?: string;
        },
  ): Promise<boolean> {
    const opts =
      typeof focusPlotIdOrOptions === "string"
        ? { focusPlotId: focusPlotIdOrOptions }
        : focusPlotIdOrOptions ?? {};
    const attachment = opts.attachment ?? null;
    const audioBlob = opts.audioBlob ?? null;
    const audioMime = opts.audioMime ?? "audio/webm";
    const trimmed = rawQuery.trim();
    const query = trimmed || (!attachment && !audioBlob ? "Scan for forest clearing" : "");
    const historyPayload = buildAtlasHistoryPayload(railTurns, 6);
    const userTurnId = nextRailTurnId("watch-user");

    setRailOpen(true);
    setRailTurns((prev) => [
      ...prev,
      {
        id: userTurnId,
        role: "user",
        content: query,
        attachment: attachment
          ? {
              name: attachment.name,
              sizeBytes: attachment.size,
              mimeType: attachment.type || "application/octet-stream",
            }
          : null,
      },
    ]);
    setRailLoading(true);

    try {
      const idToken = await getCurrentIdToken();
      if (!idToken) {
        throw new Error("Sign in to query the workspace assistant.");
      }

      const ext = audioMime.includes("mp4") ? "mp4" : audioMime.includes("wav") ? "wav" : "webm";
      const res = await assistWithAtlas({
        message: query || null,
        activeTab: "watch",
        language: "en",
        idToken,
        history: historyPayload,
        documentFile: attachment,
        audioFile: audioBlob,
        audioFileName: audioBlob ? `voice-note.${ext}` : undefined,
        screenContext: {
          batch_id: batch?.isBackendSynced ? batch.id : null,
          selected_plot_id: opts.focusPlotId ?? selectedPlot?.id ?? null,
          active_view: activeTab,
          plot_filter: plotFilter,
          is_sample: batch?.isSample ?? false,
        },
      });

      for (const action of res.ui_actions) {
        if (action.type === "FILTER_VIEW") {
          const nextFilter = action.payload.plot_filter;
          if (
            nextFilter === "ALL" ||
            nextFilter === "GREEN" ||
            nextFilter === "AMBER" ||
            nextFilter === "RED" ||
            nextFilter === "BUFFER_3KM"
          ) {
            setPlotFilter(nextFilter);
            setActiveTab("forest_map");
          }
        } else if (action.type === "RUN_WATCHDOG") {
          setAlertsExpanded(true);
          setActiveTab("forest_map");
          if (res.watchdog_result?.alerts) {
            setWatchdogAlerts(res.watchdog_result.alerts);
          }
        }
      }

      const byId = new Map(activePlots.map((p) => [p.id, p]));
      const matchedRecords: WatchPlotRecord[] = res.matched_plots.map((mp) => {
        const existing = byId.get(mp.plot_id);
        if (existing) return existing;
        return {
          id: mp.plot_id,
          plotRef: mp.plot_ref,
          farmerName: mp.owner_name || "Masked Owner",
          nicMasked: "Masked",
          district: mp.district || "Unknown",
          dsDivision: mp.ds_division || "",
          gnDivision: mp.admin_unit || "Unknown",
          areaHa: mp.area_ha ?? 0,
          arpDisplay: mp.arp_display || `${(mp.area_ha ?? 0).toFixed(2)} ha`,
          permitCode: mp.permit_code ?? null,
          permitType: mp.permit_type ?? null,
          replantingYear: null,
          wdpaOverlap: Boolean(mp.wdpa_overlap),
          nearestReserveName: mp.nearest_reserve_name || "Protected Reserve",
          nearestReserveKm: mp.nearest_reserve_km ?? 0,
          baseline2020Forest: Boolean(mp.baseline_2020_forest),
          post2020LossHa: mp.post_2020_loss_ha ?? 0,
          lossYear: mp.loss_year ?? null,
          verdict: mp.verdict,
          verdictRuleId: mp.verdict_rule_id || "",
          uiLabel: mp.ui_label || "",
          explanation: mp.explanation || "",
          replantingConfirmed: mp.officer_override === "CONFIRMED_REPLANTING",
          removedFromShipment: Boolean(mp.removed_from_shipment),
          allocatedDryKg: 0,
          geometry: { type: "Point", coordinates: [80.12, 6.58] },
          traceSteps: (mp.trace_steps || []).map((s) => ({
            level: s.level,
            title: s.title,
            summary: s.summary,
            latencyMs: s.latency_ms,
          })),
        };
      });

      setRailTurns((prev) => {
        const updated = prev.map((t) =>
          t.id === userTurnId && res.transcript ? { ...t, transcript: res.transcript } : t,
        );
        return [
          ...updated,
          {
            id: nextRailTurnId("watch-assistant"),
            role: "assistant",
            content: res.reply_text,
            blocked: res.blocked,
            matchedPlots: matchedRecords,
            citations: res.citations,
            toolTrace: res.tool_trace,
            fixCard: res.fix_card,
            rc123Checklist: res.rc123_checklist,
          },
        ];
      });
      return true;
    } catch (err) {
      // Deterministic offline preview fallback if sample batch is loaded without API connectivity
      const errMsg = err instanceof Error ? err.message : "Assistant request failed.";
      if (!batch) {
        setRailTurns((prev) => [
          ...prev,
          {
            id: nextRailTurnId("watch-err"),
            role: "assistant",
            content:
              "No batch is loaded yet. Choose a sample batch or upload supplier GeoJSON/CSV plots to inspect.",
            matchedPlots: [],
            errorMessage: errMsg,
          },
        ]);
        return true;
      }

      const lower = query.toLowerCase();
      if (lower.includes("3 km") || lower.includes("sinharaja") || lower.includes("buffer")) {
        setPlotFilter("BUFFER_3KM");
        const matches = activePlots.filter((p) => p.nearestReserveKm <= 3.0 || p.wdpaOverlap);
        setRailTurns((prev) => [
          ...prev,
          {
            id: nextRailTurnId("watch-fallback"),
            role: "assistant",
            content: `Filtered Forest map to ${matches.length} plot(s) within 3.0 km of protected reserves.`,
            matchedPlots: matches,
            errorMessage: errMsg,
          },
        ]);
        return true;
      }

      const flagged = activePlots.filter((p) => effectiveVerdict(p) !== "GREEN");
      setRailTurns((prev) => [
        ...prev,
        {
          id: nextRailTurnId("watch-fallback"),
          role: "assistant",
          content:
            flagged.length > 0
              ? `${flagged[0].plotRef} is flagged ${effectiveVerdict(flagged[0])} by rule ${flagged[0].verdictRuleId}: ${flagged[0].explanation}`
              : "All active plots in this batch pass deterministic EUDR and WDPA checks.",
          matchedPlots: flagged.slice(0, 3),
          errorMessage: errMsg,
        },
      ]);
      return true;
    } finally {
      setRailLoading(false);
    }
  }

  async function handleClearDraftAndDemo() {
    setResetModalOpen(false);
    setWatchdogAlerts(null);
    setAlertsExpanded(false);
    setRailTurns([]);
    setRailComposerInput("");
    try {
      const idToken = await getCurrentIdToken();
      if (idToken) {
        const result = await resetWorkspaceDrafts(idToken);
        const list = await refreshWorkspaceSummary(idToken);
        if (list.length > 0) {
          await loadBatchById(idToken, list[0].batch_id);
        } else {
          setBatch(null);
        }
        setUploadNotice(
          `Cleared ${result.deleted_draft_batches} draft batch(es). Preserved ${result.preserved_approved_batches} signed APPROVED batch(es).`,
        );
        return;
      }
    } catch {
      // Fall back to local clear notice if backend is offline.
    }
    if (!isBatchApproved) {
      setBatch(null);
    }
    setUploadNotice("Cleared draft and sample batch records. Signed APPROVED records remain immutable.");
  }

  async function handleSignOffAndApprove() {
    if (!batch) return;
    setSignOffError(null);

    if (batch.status === "PROCESSING") {
      setSignOffError("Batch audit is still running. Wait until all plots finish auditing.");
      return;
    }
    if (unresolvedIssues.length > 0) {
      setSignOffError(
        `Cannot sign off: ${unresolvedIssues.length} RED or AMBER plot(s) remain unresolved in this batch.`,
      );
      return;
    }
    if (activeBom.requiresNar && (!batch.narUnits || batch.narUnits <= 0)) {
      setSignOffError(
        `HS ${activeBom.hsCode} requires a positive NAR (Number of items) count before TRACES export.`,
      );
      return;
    }
    if (volumeStats.exportBlocked) {
      setSignOffError(
        volumeStats.message || "Volume or cumulative annual ledger limit exceeded (> 2,500 kg/ha/yr).",
      );
      return;
    }
    if (!attestIdChecked || !attestPermitChecked || !attestEudrChecked) {
      setSignOffError("Please confirm all three human compliance officer attestations.");
      return;
    }
    if (!signedOfficerName.trim() || signedOfficerName.trim().length < 2) {
      setSignOffError("Please enter the compliance officer full name.");
      return;
    }

    if (!batch.isBackendSynced) {
      setBatch({
        ...batch,
        status: "APPROVED",
        signedByName: signedOfficerName.trim(),
        dossierSha256: `sha256:sample-${batch.id}-${activePlots.length}plots-immutable-preview`,
      });
      return;
    }

    setSignOffBusy(true);
    try {
      const idToken = await getCurrentIdToken();
      if (!idToken) {
        throw new Error("Authentication required for compliance officer sign-off.");
      }
      await signOffBatch(idToken, batch.id, {
        officer_name: signedOfficerName.trim(),
        attest_physical_id: attestIdChecked,
        attest_original_permit: attestPermitChecked,
        attest_eudr_compliance: attestEudrChecked,
        hs_code: batch.hsCode,
        net_mass_kg: batch.netMassKg,
        commodity_content_ratio: Math.min(1, Math.max(0.01, batch.naturalRubberPct / 100)),
        harvest_days: batch.harvestDays,
        supplementary_unit_value: batch.narUnits,
      });
      await Promise.all([loadBatchById(idToken, batch.id), refreshWorkspaceSummary(idToken)]);
    } catch (err) {
      setSignOffError(err instanceof Error ? err.message : "Batch sign-off failed.");
    } finally {
      setSignOffBusy(false);
    }
  }

  async function handleDownloadTraces() {
    if (!batch) return;
    if (!batch.isBackendSynced) {
      downloadJsonFile(`traces-sample-${batch.id}.geojson`, {
        type: "FeatureCollection",
        name: batch.batchLabel,
        features: activePlots.map((p) => ({
          type: "Feature",
          properties: {
            plot_ref: p.plotRef,
            CountryOfProduction: "LK",
            Area: p.areaHa,
            area_ha: p.areaHa,
            hs_code: activeBom.hsCode,
          },
          geometry: p.geometry,
        })),
      });
      return;
    }
    setExportBusy(true);
    setSignOffError(null);
    try {
      const idToken = await getCurrentIdToken();
      if (!idToken) return;
      const geojson = await exportBatchTraces(idToken, batch.id);
      downloadJsonFile(`traces-${batch.id}.geojson`, geojson);
    } catch (err) {
      setSignOffError(err instanceof Error ? err.message : "TRACES export failed.");
    } finally {
      setExportBusy(false);
    }
  }

  async function handleDownloadDossier() {
    if (!batch) return;
    if (!batch.isBackendSynced) {
      downloadJsonFile(`audit-dossier-${batch.id}.json`, {
        batch_id: batch.id,
        status: "APPROVED",
        signed_by: batch.signedByName || signedOfficerName,
        dossier_sha256: batch.dossierSha256,
        hs_code: activeBom.hsCode,
        natural_rubber_pct: batch.naturalRubberPct,
        nar_units: batch.narUnits,
        plot_count: activePlots.length,
      });
      return;
    }
    setExportBusy(true);
    setSignOffError(null);
    try {
      const idToken = await getCurrentIdToken();
      if (!idToken) return;
      const dossier = await exportBatchDossier(idToken, batch.id);
      downloadJsonFile(`audit-dossier-${batch.id}.json`, dossier);
    } catch (err) {
      setSignOffError(err instanceof Error ? err.message : "Dossier export failed.");
    } finally {
      setExportBusy(false);
    }
  }

  if (authLoading) {
    return (
      <div
        aria-busy="true"
        aria-label="Checking authentication"
        className="mx-auto flex w-full max-w-4xl flex-col gap-4 px-4 py-8 sm:px-6"
      >
        <div className="h-20 animate-pulse rounded-[8px] border border-border bg-surface" />
        <div className="h-64 animate-pulse rounded-[8px] border border-border bg-surface" />
      </div>
    );
  }

  if (!authUser) {
    return (
      <WatchAuthGate
        onBeforeRegister={(profile) => {
          pendingBootstrapRef.current = profile;
        }}
        onAuthenticated={(profile) => {
          if (profile) {
            pendingBootstrapRef.current = profile;
          }
        }}
      />
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 py-6 sm:px-6">
      <input
        ref={uploadInputRef}
        type="file"
        accept=".geojson,.json,.csv"
        onChange={handleSupplierFileUpload}
        className="sr-only"
        aria-label="Upload supplier plots GeoJSON or CSV"
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-[-0.02em] text-ink-primary sm:text-[28px] sm:leading-[34px]">
              Supply &amp; Forest Watch
            </h1>
            {batch?.isSample && (
              <span className="rounded-[6px] border border-review-border bg-review-bg px-2.5 py-0.5 text-xs font-medium text-review-ink">
                Sample data
              </span>
            )}
            {isBatchApproved && (
              <span className="inline-flex items-center gap-1 rounded-[6px] border border-pass-border bg-pass-bg px-2.5 py-0.5 text-xs font-medium text-pass-ink">
                <Lock className="h-3 w-3" aria-hidden="true" />
                <span>APPROVED (Immutable)</span>
              </span>
            )}
          </div>
          <p className="text-sm text-ink-secondary">
            For exporters, compliance auditors, and forest watchdogs. Forest-first batch screening
            and EU TRACES export.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex min-h-[48px] flex-col justify-center rounded-[6px] border border-border bg-surface px-3 py-1.5">
            <span className="text-xs font-semibold text-ink-primary">
              {workspaceProfile?.org_name || "Isolated workspace"}
            </span>
            <span className="text-[11px] text-ink-muted">
              {authUser.email || authUser.uid}
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              void signOutUser();
            }}
            className="inline-flex min-h-[48px] items-center gap-2 rounded-[6px] border border-border bg-surface px-4 text-sm font-medium text-ink-primary hover:border-border-strong hover:bg-surface-subtle"
          >
            <LogOut className="h-4 w-4 text-brand" aria-hidden="true" />
            <span>Sign out</span>
          </button>
        </div>
      </div>

      {workspaceNotice && (
        <div className="rounded-[8px] border border-review-border bg-review-bg px-4 py-3 text-xs leading-[18px] text-review-ink">
          {workspaceNotice}
        </div>
      )}

      <div
        role="tablist"
        aria-label="Supply watch sections"
        className="flex flex-wrap gap-2 border-b border-border pb-3"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "forest_map"}
          onClick={() => setActiveTab("forest_map")}
          className={`inline-flex min-h-[48px] items-center gap-2 rounded-[6px] border px-4 text-sm font-medium transition-colors ${
            activeTab === "forest_map"
              ? "border-brand bg-brand text-white"
              : "border-border bg-surface text-ink-primary hover:bg-surface-subtle"
          }`}
        >
          <MapIcon className="h-4 w-4" aria-hidden="true" />
          <span>Forest map</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "volume_checks"}
          onClick={() => setActiveTab("volume_checks")}
          className={`inline-flex min-h-[48px] items-center gap-2 rounded-[6px] border px-4 text-sm font-medium transition-colors ${
            activeTab === "volume_checks"
              ? "border-brand bg-brand text-white"
              : "border-border bg-surface text-ink-primary hover:bg-surface-subtle"
          }`}
        >
          <Scale className="h-4 w-4" aria-hidden="true" />
          <span>Volume checks</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "traces_export"}
          onClick={() => setActiveTab("traces_export")}
          className={`inline-flex min-h-[48px] items-center gap-2 rounded-[6px] border px-4 text-sm font-medium transition-colors ${
            activeTab === "traces_export"
              ? "border-brand bg-brand text-white"
              : "border-border bg-surface text-ink-primary hover:bg-surface-subtle"
          }`}
        >
          <FileCheck2 className="h-4 w-4" aria-hidden="true" />
          <span>Export for EU (TRACES)</span>
        </button>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void runAssistantCommand(commandInput);
        }}
        className="flex flex-col gap-2 rounded-[8px] border border-border bg-surface p-3 sm:flex-row sm:items-center"
      >
        <div className="flex flex-1 items-center gap-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[6px] bg-atlas-soft text-atlas">
            <Compass className="h-4 w-4" aria-hidden="true" />
          </span>
          <input
            type="text"
            value={commandInput}
            onChange={(e) => setCommandInput(e.target.value)}
            placeholder={`Ask ${BRAND.assistantName}: "Show plots within 3 km of Sinharaja" or "Scan for forest clearing"`}
            aria-label={`${BRAND.assistantName} Map Command Bar`}
            className="min-h-[48px] w-full rounded-[6px] border border-border bg-surface px-3 text-sm text-ink-primary focus:border-border-strong focus:outline-none"
          />
        </div>
        <div className="flex gap-2">
          <button
            type="submit"
            className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-[6px] bg-atlas px-4 text-sm font-medium text-white hover:opacity-95 sm:flex-initial"
          >
            <Sparkles className="h-4 w-4" aria-hidden="true" />
            <span>Ask {BRAND.assistantName}</span>
          </button>
          <button
            type="button"
            onClick={() => setRailOpen((prev) => !prev)}
            className="inline-flex min-h-[48px] items-center justify-center rounded-[6px] border border-border bg-surface-subtle px-3 text-xs font-medium text-ink-primary hover:border-border-strong"
          >
            {railOpen ? "Hide rail" : "Open rail"}
          </button>
        </div>
      </form>

      {uploadError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-[8px] border border-block-border bg-block-bg px-4 py-3 text-xs leading-[18px] text-block-ink"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{uploadError}</span>
        </div>
      )}

      {uploadNotice && (
        <div className="rounded-[8px] border border-border bg-surface px-4 py-3 text-xs leading-[18px] text-ink-secondary">
          {uploadNotice}
        </div>
      )}

      {batch && batch.status === "PROCESSING" && (
        <div
          aria-live="polite"
          className="flex flex-col gap-2 rounded-[8px] border border-border bg-surface p-4"
        >
          <div className="flex items-center justify-between text-xs font-medium text-ink-primary">
            <span>
              Auditing plot {batch.completedPlots} of {batch.totalPlots}...
            </span>
            <span className="tabular-nums text-ink-secondary">{batch.progressPct.toFixed(0)}%</span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-surface-subtle">
            <div
              className="h-full bg-brand transition-all duration-300"
              style={{ width: `${Math.max(5, Math.min(100, batch.progressPct))}%` }}
            />
          </div>
        </div>
      )}

      <div className="flex items-start gap-5">
        <div className="flex min-w-0 flex-1 flex-col gap-5">
          {activeTab === "forest_map" && !batch && (
            <section
              aria-label="Empty workspace welcome"
              className="flex flex-col gap-5 rounded-[8px] border border-border bg-surface p-6"
            >
              <div className="flex flex-col gap-1.5">
                <h2 className="text-[18px] font-semibold text-ink-primary">
                  Start monitoring your rubber supply chain
                </h2>
                <p className="max-w-2xl text-sm leading-6 text-ink-secondary">
                  Upload a supplier GeoJSON or CSV batch to screen every plot against 2020 forests
                  and Sri Lankan protected reserves, or load a sample batch below.
                </p>
              </div>

              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  disabled={batchBusy}
                  onClick={() => uploadInputRef.current?.click()}
                  className="inline-flex min-h-[48px] items-center gap-2 rounded-[6px] bg-brand px-5 text-sm font-medium text-white hover:bg-brand-hover disabled:opacity-60"
                >
                  <FileUp className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {batchBusy ? "Starting batch audit..." : "Upload supplier plots (GeoJSON / CSV)"}
                  </span>
                </button>
              </div>

              <div className="flex flex-col gap-2.5 border-t border-border pt-4">
                <span className="text-xs font-semibold text-ink-primary">
                  Try a sample (labeled sample data)
                </span>
                <div className="grid gap-3 sm:grid-cols-3">
                  {(Object.keys(SAMPLE_WATCH_SCENARIOS) as SampleScenarioId[]).map((id) => {
                    const scenario = SAMPLE_WATCH_SCENARIOS[id];
                    return (
                      <button
                        key={id}
                        type="button"
                        disabled={batchBusy}
                        onClick={() => {
                          void loadSampleScenario(id);
                        }}
                        className="flex min-h-[48px] flex-col gap-1 rounded-[8px] border border-border bg-surface-subtle p-4 text-left transition-colors hover:border-border-strong hover:bg-surface disabled:opacity-60"
                      >
                        <span className="text-sm font-semibold text-ink-primary">
                          {scenario.title}
                        </span>
                        <span className="text-xs leading-[18px] text-ink-secondary">
                          {scenario.description}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </section>
          )}

          {activeTab === "forest_map" && batch && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-border bg-surface px-4 py-3">
                <div className="flex flex-col gap-0.5">
                  <span className="text-sm font-semibold text-ink-primary">
                    {batch.batchLabel}
                  </span>
                  <span className="tabular-nums text-xs text-ink-muted">
                    {activePlots.length} active plot(s) | Status: {batch.status}
                    {batch.isSample ? " | Sample data" : ""}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {workspaceBatches.length > 1 && (
                    <select
                      aria-label="Switch workspace batch"
                      value={batch.id}
                      onChange={async (e) => {
                        const targetId = e.target.value;
                        const idToken = await getCurrentIdToken();
                        if (idToken && targetId) {
                          await loadBatchById(idToken, targetId);
                        }
                      }}
                      className="min-h-[40px] rounded-[6px] border border-border bg-surface px-2.5 text-xs text-ink-primary"
                    >
                      {workspaceBatches.map((item) => (
                        <option key={item.batch_id} value={item.batch_id}>
                          {item.label || item.batch_id} ({item.status})
                        </option>
                      ))}
                    </select>
                  )}

                  <button
                    type="button"
                    disabled={batchBusy}
                    onClick={() => uploadInputRef.current?.click()}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[6px] border border-brand bg-brand-soft px-3 text-xs font-medium text-brand hover:bg-surface disabled:opacity-60"
                  >
                    <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Upload supplier plots</span>
                  </button>

                  {(Object.keys(SAMPLE_WATCH_SCENARIOS) as SampleScenarioId[]).map((id) => (
                    <button
                      key={id}
                      type="button"
                      disabled={batchBusy}
                      onClick={() => {
                        void loadSampleScenario(id);
                      }}
                      className="min-h-[40px] rounded-[6px] border border-border bg-surface px-3 text-xs font-medium text-ink-secondary hover:border-border-strong disabled:opacity-60"
                    >
                      {SAMPLE_WATCH_SCENARIOS[id].title}
                    </button>
                  ))}
                </div>
              </div>

              {batch.integrityIssues.length > 0 && (
                <div className="flex flex-col gap-1.5 rounded-[8px] border border-review-border bg-review-bg p-3.5 text-xs text-review-ink">
                  <span className="font-semibold">Batch integrity warnings detected</span>
                  {batch.integrityIssues.map((issue, idx) => (
                    <p key={idx}>
                      {issue.code}: {issue.message}
                    </p>
                  ))}
                </div>
              )}

              <section className="grid gap-3 sm:grid-cols-3" aria-label="Measured batch metrics">
                <div className="flex flex-col gap-1 rounded-[8px] border border-border bg-surface p-4">
                  <span className="text-xs text-ink-muted">
                    Forest-free land verified (in this batch)
                  </span>
                  <span className="tabular-nums text-2xl font-semibold text-pass-ink">
                    {metrics.greenHa.toFixed(2)} ha
                  </span>
                </div>

                <div className="flex flex-col gap-1 rounded-[8px] border border-border bg-surface p-4">
                  <span className="text-xs text-ink-muted">
                    Forest clearing found (in this batch)
                  </span>
                  <span className="tabular-nums text-2xl font-semibold text-block-ink">
                    {metrics.clearingHa.toFixed(2)} ha
                  </span>
                  {metrics.nearestFlaggedKm !== null && (
                    <span className="tabular-nums text-[11px] text-ink-secondary">
                      Nearest reserve: {metrics.nearestFlaggedKm.toFixed(1)} km (
                      {metrics.nearestFlaggedName || "Protected Reserve"})
                    </span>
                  )}
                </div>

                <div className="flex flex-col gap-1 rounded-[8px] border border-border bg-surface p-4">
                  <span className="text-xs text-ink-muted">
                    Farmers kept selling (replanting confirmed)
                  </span>
                  <span className="tabular-nums text-2xl font-semibold text-ink-primary">
                    {metrics.replantingKept}
                  </span>
                </div>
              </section>

              <WatchForestMap
                plots={batch.plots}
                reserves={reservesGeoJson}
                selectedPlotId={selectedPlot?.id ?? null}
                onSelectPlot={(plot) => setSelectedPlot(plot)}
              />

              <section className="flex flex-col gap-3 rounded-[8px] border border-border bg-surface p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Radar className="h-4 w-4 text-block-ink" aria-hidden="true" />
                    <h2 className="text-[15px] font-semibold text-ink-primary">
                      Rainforest Watchdog Sweep ({displayedAlerts.length} alert
                      {displayedAlerts.length === 1 ? "" : "s"})
                    </h2>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {alertsExpanded && displayedAlerts.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          downloadJsonFile(`watchdog-sweep-${batch.id}.json`, {
                            batch_id: batch.id,
                            total_alerts: displayedAlerts.length,
                            pii_redacted: true,
                            alerts: displayedAlerts.map((a) => a.anonymized_incident_card),
                          })
                        }
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border border-border bg-surface px-3 text-xs font-medium text-ink-primary hover:border-border-strong"
                      >
                        <Download className="h-3.5 w-3.5 text-atlas" aria-hidden="true" />
                        <span>Export anonymized alerts</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={watchdogLoading}
                      onClick={() => {
                        if (alertsExpanded) {
                          setAlertsExpanded(false);
                        } else {
                          void handleRunWatchdogSweep();
                        }
                      }}
                      className="inline-flex min-h-[44px] items-center gap-2 rounded-[6px] border border-border-strong bg-surface-subtle px-3 text-xs font-medium text-ink-primary hover:bg-surface disabled:opacity-60"
                    >
                      <span>
                        {watchdogLoading
                          ? "Scanning reserves..."
                          : alertsExpanded
                            ? "Hide alerts"
                            : "Scan for forest clearing"}
                      </span>
                    </button>
                  </div>
                </div>

                {watchdogError && (
                  <p className="text-xs text-block-ink">{watchdogError}</p>
                )}

                {alertsExpanded && (
                  <div className="flex flex-col gap-2.5">
                    {displayedAlerts.length === 0 ? (
                      <p className="text-xs text-ink-secondary">
                        Zero reserve overlaps or post-2020 clearing alerts in this batch.
                      </p>
                    ) : (
                      displayedAlerts.map((alert) => (
                        <div
                          key={alert.alert_id}
                          className="flex flex-col justify-between gap-3 rounded-[6px] border border-border bg-surface-subtle p-3 sm:flex-row sm:items-center"
                        >
                          <div className="flex flex-col gap-1">
                            <div className="flex items-center gap-2">
                              <StatusBadge verdict={alert.severity} />
                              <span className="text-xs font-semibold text-ink-primary">
                                {alert.plot_ref}
                              </span>
                            </div>
                            <p className="text-xs leading-[18px] text-ink-secondary">
                              {alert.summary}
                            </p>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            <a
                              href={alert.wa_me_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[6px] border border-border bg-surface px-3 text-xs font-medium text-ink-primary hover:border-border-strong"
                            >
                              <MessageSquareShare
                                className="h-3.5 w-3.5 text-brand"
                                aria-hidden="true"
                              />
                              <span>Share alert on WhatsApp</span>
                            </a>
                            <button
                              type="button"
                              onClick={() =>
                                downloadJsonFile(
                                  `watchdog-alert-${alert.plot_ref}.json`,
                                  alert.anonymized_incident_card,
                                )
                              }
                              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[6px] border border-border bg-surface px-3 text-xs font-medium text-ink-primary hover:border-border-strong"
                            >
                              <Download className="h-3.5 w-3.5 text-atlas" aria-hidden="true" />
                              <span>Share alert report (no personal data)</span>
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </section>

              <section className="flex flex-col gap-3 rounded-[8px] border border-border bg-surface p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="relative min-w-[200px] flex-1">
                    <Search
                      className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
                      aria-hidden="true"
                    />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search plot ref, district, GN, or permit..."
                      aria-label="Search supplier plots"
                      className="min-h-[44px] w-full rounded-[6px] border border-border bg-surface pl-9 pr-3 text-sm text-ink-primary focus:border-border-strong focus:outline-none"
                    />
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        { id: "ALL", label: "All" },
                        { id: "GREEN", label: "Pass" },
                        { id: "AMBER", label: "Review" },
                        { id: "RED", label: "Block" },
                        { id: "BUFFER_3KM", label: "Within 3 km" },
                      ] as { id: PlotFilter; label: string }[]
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setPlotFilter(f.id)}
                        className={`min-h-[40px] rounded-[6px] border px-3 text-xs font-medium ${
                          plotFilter === f.id
                            ? "border-brand bg-brand-soft text-brand"
                            : "border-border bg-surface text-ink-secondary hover:border-border-strong"
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-border text-ink-muted">
                        <th className="py-2.5 pr-3 font-medium">Plot</th>
                        <th className="py-2.5 pr-3 font-medium">GN / District</th>
                        <th className="py-2.5 pr-3 font-medium">Area</th>
                        <th className="py-2.5 pr-3 font-medium">Reserve</th>
                        <th className="py-2.5 pr-3 font-medium">Status</th>
                        <th className="py-2.5 text-right font-medium">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredPlots.map((plot) => {
                        const v = effectiveVerdict(plot);
                        return (
                          <tr key={plot.id} className="border-b border-border last:border-b-0">
                            <td className="py-3 pr-3 font-semibold text-ink-primary">
                              <div>{plot.plotRef}</div>
                              <div className="font-normal text-ink-muted">
                                {plot.permitCode || plot.nicMasked}
                              </div>
                            </td>
                            <td className="py-3 pr-3 text-ink-secondary">
                              <div>{plot.gnDivision}</div>
                              <div>{plot.district}</div>
                            </td>
                            <td className="tabular-nums py-3 pr-3 text-ink-primary">
                              {plot.arpDisplay}
                            </td>
                            <td className="tabular-nums py-3 pr-3 text-ink-secondary">
                              {plot.wdpaOverlap
                                ? "0.0 km (Overlap)"
                                : `${plot.nearestReserveKm.toFixed(1)} km`}
                            </td>
                            <td className="py-3 pr-3">
                              <StatusBadge verdict={v} />
                            </td>
                            <td className="py-3 text-right">
                              <div className="inline-flex gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setSelectedPlot(plot)}
                                  className="min-h-[40px] rounded-[6px] border border-border bg-surface-subtle px-3 font-medium text-ink-primary hover:border-border-strong"
                                >
                                  Inspect
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    void runAssistantCommand(`Why is ${plot.plotRef} flagged?`, plot.id);
                                  }}
                                  className="min-h-[40px] rounded-[6px] border border-atlas bg-atlas-soft px-3 font-medium text-atlas hover:bg-surface"
                                >
                                  Ask {BRAND.assistantName}
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}

          {activeTab === "volume_checks" && (
            <section className="flex flex-col gap-5">
              <div className="flex flex-col gap-4 rounded-[8px] border border-border bg-surface p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-[18px] font-semibold text-ink-primary">
                      RRISL 3-Zone Rubber Yield &amp; BOM Check
                    </h2>
                    <p className="text-xs text-ink-secondary">
                      Green &lt;= 1,500 kg/ha/yr | Amber 1,500 to 2,500 kg/ha/yr | Red &gt; 2,500
                      kg/ha/yr {customsSaving ? "| Saving..." : ""}
                    </p>
                  </div>
                  {!batch && (
                    <button
                      type="button"
                      onClick={() => {
                        void loadSampleScenario("clean");
                      }}
                      className="min-h-[44px] rounded-[6px] border border-brand bg-brand-soft px-3 text-xs font-medium text-brand"
                    >
                      Load Clean Sample Batch
                    </button>
                  )}
                </div>

                {batch && (
                  <div className="grid gap-3 sm:grid-cols-4">
                    <label className="flex flex-col gap-1 sm:col-span-2">
                      <span className="text-xs font-medium text-ink-secondary">
                        Product HS Code &amp; BOM Preset
                      </span>
                      <select
                        value={selectedBomId}
                        disabled={isBatchApproved}
                        onChange={(e) => {
                          const next = BOM_PRESETS.find((b) => b.id === e.target.value);
                          setSelectedBomId(e.target.value);
                          if (next) {
                            void persistBatchCustoms({
                              hsCode: next.hsCode,
                              naturalRubberPct: next.defaultPct,
                            });
                          }
                        }}
                        className="min-h-[48px] rounded-[6px] border border-border bg-surface px-3 text-sm text-ink-primary"
                      >
                        {BOM_PRESETS.map((preset) => (
                          <option key={preset.id} value={preset.id}>
                            {preset.label}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="flex flex-col gap-1">
                      <span className="text-xs font-medium text-ink-secondary">
                        Natural rubber content (%)
                      </span>
                      <input
                        type="number"
                        min="1"
                        max="100"
                        disabled={isBatchApproved}
                        value={batch.naturalRubberPct}
                        onChange={(e) =>
                          setBatch({
                            ...batch,
                            naturalRubberPct: Number(e.target.value) || 0,
                          })
                        }
                        onBlur={(e) =>
                          void persistBatchCustoms({
                            naturalRubberPct: Math.min(100, Math.max(1, Number(e.target.value) || 100)),
                          })
                        }
                        className="min-h-[48px] rounded-[6px] border border-border bg-surface px-3 text-sm tabular-nums text-ink-primary"
                      />
                    </label>

                    <label className="flex flex-col gap-1">
                      <span className="text-xs font-medium text-ink-secondary">
                        Shipment Net Mass (kg)
                      </span>
                      <input
                        type="number"
                        min="1"
                        disabled={isBatchApproved}
                        value={batch.netMassKg}
                        onChange={(e) =>
                          setBatch({
                            ...batch,
                            netMassKg: Number(e.target.value) || 0,
                          })
                        }
                        onBlur={(e) =>
                          void persistBatchCustoms({
                            netMassKg: Math.max(1, Number(e.target.value) || 1),
                          })
                        }
                        className="min-h-[48px] rounded-[6px] border border-border bg-surface px-3 text-sm tabular-nums text-ink-primary"
                      />
                    </label>
                  </div>
                )}

                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="rounded-[6px] border border-border bg-surface-subtle p-3.5">
                    <span className="text-xs text-ink-muted">Implied Dry Rubber Mass</span>
                    <p className="tabular-nums text-lg font-semibold text-ink-primary">
                      {Math.round(volumeStats.impliedDryKg).toLocaleString("en-US")} kg
                    </p>
                  </div>
                  <div className="rounded-[6px] border border-border bg-surface-subtle p-3.5">
                    <span className="text-xs text-ink-muted">
                      Cumulative Annualized Yield
                    </span>
                    <p className="tabular-nums text-lg font-semibold text-ink-primary">
                      {Math.round(volumeStats.cumulativeYield).toLocaleString("en-US")} kg/ha/yr
                    </p>
                  </div>
                  <div className="flex flex-col justify-between rounded-[6px] border border-border bg-surface-subtle p-3.5">
                    <span className="text-xs text-ink-muted">RRISL Zone Status</span>
                    <div className="mt-1">
                      <StatusBadge verdict={volumeStats.zone} />
                    </div>
                  </div>
                </div>

                {volumeStats.cumulativeReuseBlocked && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-[6px] border border-block-border bg-block-bg p-3 text-xs text-block-ink"
                  >
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{volumeStats.message}</span>
                  </div>
                )}
              </div>

              <div className="flex flex-col gap-3 rounded-[8px] border border-border bg-surface p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-[15px] font-semibold text-ink-primary">
                      Rubber already supplied per plot this year ({ledgerYear} Ledger)
                    </h3>
                    <p className="text-xs text-ink-secondary">
                      Persisted in Cloud Firestore across shipments to block plot reuse beyond RRISL
                      capacity.
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => setResetModalOpen(true)}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border border-block-border bg-block-bg px-3 text-xs font-medium text-block-ink"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Clear draft &amp; demo records</span>
                  </button>
                </div>

                {ledgerEntries.length === 0 ? (
                  <p className="rounded-[6px] border border-border bg-surface-subtle p-4 text-xs text-ink-secondary">
                    No approved shipments recorded in the {ledgerYear} annual ledger yet. Signed
                    APPROVED batches accumulate here automatically.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-border text-ink-muted">
                          <th className="py-2 pr-3 font-medium">Plot / Permit Key</th>
                          <th className="py-2 pr-3 font-medium">Area</th>
                          <th className="py-2 pr-3 font-medium">Approved Dry NR (YTD)</th>
                          <th className="py-2 pr-3 font-medium">Yield (kg/ha/yr)</th>
                          <th className="py-2 font-medium">Ledger Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {ledgerEntries.map((row) => (
                          <tr key={row.plot_key} className="border-b border-border last:border-b-0">
                            <td className="py-2.5 pr-3 font-semibold text-ink-primary">
                              {row.plot_key}
                            </td>
                            <td className="tabular-nums py-2.5 pr-3 text-ink-primary">
                              {row.area_ha.toFixed(2)} ha
                            </td>
                            <td className="tabular-nums py-2.5 pr-3 text-ink-primary">
                              {Math.round(row.total_approved_dry_kg).toLocaleString("en-US")} kg
                            </td>
                            <td className="tabular-nums py-2.5 pr-3 text-ink-secondary">
                              {Math.round(row.cumulative_yield_kg_ha_yr ?? 0).toLocaleString("en-US")}
                            </td>
                            <td className="py-2.5">
                              <StatusBadge
                                verdict={row.zone ?? "GREEN"}
                                label={row.status_label ?? "Within normal cap"}
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </section>
          )}

          {activeTab === "traces_export" && (
            <section className="flex flex-col gap-5 rounded-[8px] border border-border bg-surface p-5">
              {!batch ? (
                <div className="flex flex-col gap-3">
                  <h2 className="text-[18px] font-semibold text-ink-primary">
                    Export for EU (TRACES NT v3.0)
                  </h2>
                  <p className="text-sm text-ink-secondary">
                    Load a sample batch or upload supplier plots on the Forest map tab first.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      void loadSampleScenario("clean");
                    }}
                    className="inline-flex min-h-[48px] w-fit items-center gap-2 rounded-[6px] bg-brand px-4 text-sm font-medium text-white"
                  >
                    Load Clean Sample Batch
                  </button>
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-[18px] font-semibold text-ink-primary">
                        Review and sign off for EU TRACES Export
                      </h2>
                      <p className="text-xs text-ink-secondary">
                        Mandatory human compliance officer sign-off before generating TRACES NT
                        v3.0 GeoJSON and SHA-256 dossier.
                      </p>
                    </div>
                    <StatusBadge
                      verdict={
                        unresolvedIssues.length === 0 && !volumeStats.exportBlocked
                          ? "GREEN"
                          : "RED"
                      }
                      label={
                        unresolvedIssues.length === 0 && !volumeStats.exportBlocked
                          ? "Zero unresolved flags"
                          : unresolvedIssues.length > 0
                            ? `${unresolvedIssues.length} flag(s) open`
                            : "Volume / NAR gate open"
                      }
                    />
                  </div>

                  <div className="rounded-[8px] border border-border bg-surface-subtle">
                    <button
                      type="button"
                      onClick={() => setCustomsOpen((prev) => !prev)}
                      aria-expanded={customsOpen}
                      className="flex min-h-[48px] w-full items-center justify-between px-4 text-left text-sm font-medium text-ink-primary"
                    >
                      <span>Optional EU Customs Details (HS {activeBom.hsCode})</span>
                      {customsOpen ? (
                        <ChevronUp className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <ChevronDown className="h-4 w-4" aria-hidden="true" />
                      )}
                    </button>

                    {customsOpen && (
                      <div className="grid gap-3 border-t border-border p-4 sm:grid-cols-3">
                        <label className="flex flex-col gap-1">
                          <span className="text-xs font-medium text-ink-secondary">HS Code</span>
                          <select
                            value={selectedBomId}
                            disabled={isBatchApproved}
                            onChange={(e) => {
                              const next = BOM_PRESETS.find((b) => b.id === e.target.value);
                              setSelectedBomId(e.target.value);
                              if (next) {
                                void persistBatchCustoms({
                                  hsCode: next.hsCode,
                                  naturalRubberPct: next.defaultPct,
                                });
                              }
                            }}
                            className="min-h-[48px] rounded-[6px] border border-border bg-surface px-3 text-sm text-ink-primary"
                          >
                            {BOM_PRESETS.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.label}
                              </option>
                            ))}
                          </select>
                        </label>

                        <label className="flex flex-col gap-1">
                          <span className="text-xs font-medium text-ink-secondary">
                            Natural rubber content (%)
                          </span>
                          <input
                            type="number"
                            min="1"
                            max="100"
                            disabled={isBatchApproved}
                            value={batch.naturalRubberPct}
                            onChange={(e) =>
                              setBatch({
                                ...batch,
                                naturalRubberPct: Number(e.target.value) || 0,
                              })
                            }
                            onBlur={(e) =>
                              void persistBatchCustoms({
                                naturalRubberPct: Math.min(
                                  100,
                                  Math.max(1, Number(e.target.value) || 100),
                                ),
                              })
                            }
                            className="min-h-[48px] rounded-[6px] border border-border bg-surface px-3 text-sm tabular-nums text-ink-primary"
                          />
                        </label>

                        <label className="flex flex-col gap-1">
                          <span className="text-xs font-medium text-ink-secondary">
                            NAR Item Count {activeBom.requiresNar ? "(Mandatory)" : "(Optional)"}
                          </span>
                          <input
                            type="number"
                            min="0"
                            disabled={isBatchApproved}
                            value={batch.narUnits ?? ""}
                            placeholder={activeBom.requiresNar ? "Required for HS 4011/4013" : "N/A"}
                            onChange={(e) =>
                              setBatch({
                                ...batch,
                                narUnits: e.target.value ? Number(e.target.value) : null,
                              })
                            }
                            onBlur={(e) =>
                              void persistBatchCustoms({
                                narUnits: e.target.value ? Number(e.target.value) : null,
                              })
                            }
                            className="min-h-[48px] rounded-[6px] border border-border bg-surface px-3 text-sm tabular-nums text-ink-primary"
                          />
                        </label>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-col gap-3 rounded-[8px] border border-border p-4">
                    <h3 className="text-sm font-semibold text-ink-primary">
                      Human Compliance Officer Attestations
                    </h3>

                    <label className="flex min-h-[40px] items-start gap-2.5 text-xs leading-5 text-ink-secondary">
                      <input
                        type="checkbox"
                        disabled={isBatchApproved}
                        checked={isBatchApproved || attestIdChecked}
                        onChange={(e) => setAttestIdChecked(e.target.checked)}
                        className="mt-1 h-4 w-4 accent-brand"
                      />
                      <span>
                        I confirm physical seller ID and original land deed/permit records were
                        sighted for every farmer in this batch.
                      </span>
                    </label>

                    <label className="flex min-h-[40px] items-start gap-2.5 text-xs leading-5 text-ink-secondary">
                      <input
                        type="checkbox"
                        disabled={isBatchApproved}
                        checked={isBatchApproved || attestPermitChecked}
                        onChange={(e) => setAttestPermitChecked(e.target.checked)}
                        className="mt-1 h-4 w-4 accent-brand"
                      />
                      <span>
                        I confirm any replanting plots were visually verified and zero post-31 Dec
                        2020 natural forest conversion remains.
                      </span>
                    </label>

                    <label className="flex min-h-[40px] items-start gap-2.5 text-xs leading-5 text-ink-secondary">
                      <input
                        type="checkbox"
                        disabled={isBatchApproved}
                        checked={isBatchApproved || attestEudrChecked}
                        onChange={(e) => setAttestEudrChecked(e.target.checked)}
                        className="mt-1 h-4 w-4 accent-brand"
                      />
                      <span>
                        I accept compliance officer sign-off responsibility for EU TRACES NT v3.0
                        submission and 5-year record retention.
                      </span>
                    </label>

                    <label className="flex flex-col gap-1 sm:max-w-sm">
                      <span className="text-xs font-medium text-ink-secondary">
                        Compliance Officer Full Name
                      </span>
                      <input
                        type="text"
                        disabled={isBatchApproved}
                        value={isBatchApproved ? batch.signedByName || signedOfficerName : signedOfficerName}
                        onChange={(e) => setSignedOfficerName(e.target.value)}
                        placeholder="e.g. R. Fernando"
                        className="min-h-[48px] rounded-[6px] border border-border bg-surface px-3 text-sm text-ink-primary"
                      />
                    </label>

                    {signOffError && (
                      <div
                        role="alert"
                        className="flex items-start gap-2 rounded-[6px] border border-block-border bg-block-bg p-3 text-xs text-block-ink"
                      >
                        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>{signOffError}</span>
                      </div>
                    )}

                    {!isBatchApproved ? (
                      <button
                        type="button"
                        disabled={signOffBusy}
                        onClick={() => {
                          void handleSignOffAndApprove();
                        }}
                        className="inline-flex min-h-[48px] w-fit items-center gap-2 rounded-[6px] bg-brand px-5 text-sm font-medium text-white hover:bg-brand-hover disabled:opacity-60"
                      >
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                        <span>{signOffBusy ? "Signing off..." : "Review and sign off"}</span>
                      </button>
                    ) : (
                      <div className="flex flex-col gap-3 rounded-[6px] border border-pass-border bg-pass-bg p-4">
                        <div className="flex items-center gap-2 text-sm font-semibold text-pass-ink">
                          <Lock className="h-4 w-4" aria-hidden="true" />
                          <span>
                            Batch signed by {batch.signedByName || signedOfficerName} and locked
                            (APPROVED)
                          </span>
                        </div>
                        {batch.dossierSha256 && (
                          <p className="break-all font-mono text-xs text-pass-ink">
                            SHA-256: {batch.dossierSha256}
                          </p>
                        )}
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={exportBusy}
                            onClick={() => {
                              void handleDownloadTraces();
                            }}
                            className="inline-flex min-h-[48px] items-center gap-2 rounded-[6px] bg-brand px-4 text-sm font-medium text-white hover:bg-brand-hover disabled:opacity-60"
                          >
                            <Download className="h-4 w-4" aria-hidden="true" />
                            <span>Download TRACES GeoJSON</span>
                          </button>
                          <button
                            type="button"
                            disabled={exportBusy}
                            onClick={() => {
                              void handleDownloadDossier();
                            }}
                            className="inline-flex min-h-[48px] items-center gap-2 rounded-[6px] border border-border-strong bg-surface px-4 text-sm font-medium text-ink-primary hover:bg-surface-subtle disabled:opacity-60"
                          >
                            <FileCheck2 className="h-4 w-4 text-brand" aria-hidden="true" />
                            <span>Download audit record (tamper-proof)</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => window.print()}
                            className="inline-flex min-h-[48px] items-center gap-2 rounded-[6px] border border-border bg-surface px-4 text-sm font-medium text-ink-primary hover:bg-surface-subtle"
                          >
                            <Printer className="h-4 w-4 text-ink-secondary" aria-hidden="true" />
                            <span>Print audit summary</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </>
              )}
            </section>
          )}
        </div>

        <AssistantInspectorRail
          open={railOpen}
          onClose={() => setRailOpen(false)}
          turns={railTurns}
          isLoading={railLoading}
          composerValue={railComposerInput}
          onComposerChange={setRailComposerInput}
          onSendMessage={({ text, attachment }) =>
            runAssistantCommand(text, { attachment })
          }
          onSendAudio={async (blob, mimeType) => {
            const draft = railComposerInput.trim();
            if (draft) {
              setRailComposerInput("");
            }
            await runAssistantCommand(draft, { audioBlob: blob, audioMime: mimeType });
          }}
          onQuickCommand={(cmd) => {
            setCommandInput(cmd);
            void runAssistantCommand(cmd);
          }}
          onClearChat={() => {
            setRailTurns([]);
            setRailComposerInput("");
          }}
          onSelectPlot={(plot) => setSelectedPlot(plot)}
        />
      </div>

      <PlotInspectionModal
        key={selectedPlot?.id ?? "none"}
        plot={selectedPlot}
        isSample={Boolean(batch?.isSample)}
        isBatchApproved={Boolean(isBatchApproved)}
        onClose={() => setSelectedPlot(null)}
        onConfirmReplanting={handleConfirmReplanting}
        onRemoveFromShipment={handleRemovePlot}
        onInspectPhoto={batch?.isBackendSynced ? handleInspectFieldPhoto : undefined}
      />

      <Modal
        open={resetModalOpen}
        onClose={() => setResetModalOpen(false)}
        title="Are you sure?"
        subtitle="Clear draft and demo records from this workspace"
        maxWidthClass="max-w-md"
      >
        <div className="flex flex-col gap-4">
          <p className="text-sm leading-6 text-ink-secondary">
            This clears only unsigned draft and sample batch records. Any signed APPROVED batches
            and annual ledger entries stay immutable for 5-year EUDR Article 12 retention.
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setResetModalOpen(false)}
              className="min-h-[48px] rounded-[6px] border border-border bg-surface px-4 text-sm font-medium text-ink-primary"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                void handleClearDraftAndDemo();
              }}
              className="inline-flex min-h-[48px] items-center gap-2 rounded-[6px] bg-block-ink px-4 text-sm font-medium text-white"
            >
              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
              <span>Yes, clear draft &amp; demo</span>
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
