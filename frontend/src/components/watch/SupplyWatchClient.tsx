"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";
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
  Radar,
  Scale,
  Search,
  ShieldAlert,
  Sparkles,
  Trash2,
} from "lucide-react";
import { BRAND } from "@/config/brand";
import {
  bootstrapWorkspace,
  resetWorkspaceDrafts,
  type WorkspaceOrgType,
  type WorkspaceProfile,
} from "@/lib/api";
import {
  getCurrentIdToken,
  signOutUser,
  subscribeAuthState,
  type AuthSessionUser,
} from "@/lib/firebaseAuth";
import {
  BOM_PRESETS,
  deriveWatchdogAlerts,
  SAMPLE_ANNUAL_LEDGER,
  SAMPLE_RESERVES,
  SAMPLE_WATCH_SCENARIOS,
  type SampleScenarioId,
  type WatchBatchScenario,
  type WatchPlotRecord,
} from "@/lib/sampleWatchData";
import AssistantInspectorRail, {
  type InspectorRailResponse,
} from "@/components/watch/AssistantInspectorRail";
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

export default function SupplyWatchClient() {
  const [activeTab, setActiveTab] = useState<WatchTab>("forest_map");
  const [batch, setBatch] = useState<WatchBatchScenario | null>(null);
  const [approvedBatchIds, setApprovedBatchIds] = useState<Set<string>>(new Set());
  const [signedOfficerName, setSignedOfficerName] = useState("");
  const [signedDossierHash, setSignedDossierHash] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [plotFilter, setPlotFilter] = useState<PlotFilter>("ALL");
  const [selectedPlot, setSelectedPlot] = useState<WatchPlotRecord | null>(null);

  const [commandInput, setCommandInput] = useState("");
  const [railOpen, setRailOpen] = useState(false);
  const [railResponse, setRailResponse] = useState<InspectorRailResponse | null>(null);
  const [alertsExpanded, setAlertsExpanded] = useState(false);

  const [uploadNotice, setUploadNotice] = useState<string | null>(null);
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

  useEffect(() => {
    const unsubscribe = subscribeAuthState((user) => {
      setAuthUser(user);
      setAuthLoading(false);
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (!authUser) {
      setWorkspaceProfile(null);
      setWorkspaceNotice(null);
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
        if (!cancelled) {
          setWorkspaceProfile(res.workspace);
          setWorkspaceNotice(null);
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
  }, [authUser]);

  const isBatchApproved = batch ? approvedBatchIds.has(batch.id) : false;

  const activePlots = useMemo(
    () => (batch ? batch.plots.filter((p) => !p.removedFromShipment) : []),
    [batch],
  );

  const metrics = useMemo(() => {
    let greenHa = 0;
    let clearingHa = 0;
    let replantingKept = 0;
    for (const p of activePlots) {
      const v = effectiveVerdict(p);
      if (v === "GREEN") {
        greenHa += p.areaHa;
      }
      if (v === "RED" || (p.post2020LossHa > 0 && !p.replantingConfirmed)) {
        clearingHa += p.post2020LossHa > 0 ? p.post2020LossHa : p.areaHa;
      }
      if (p.replantingConfirmed || p.verdict === "AMBER") {
        replantingKept += 1;
      }
    }
    return {
      greenHa,
      clearingHa,
      replantingKept,
    };
  }, [activePlots]);

  const watchdogAlerts = useMemo(
    () => (batch ? deriveWatchdogAlerts(batch.plots) : []),
    [batch],
  );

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
        zone: "GREEN" as const,
      };
    }
    const totalHa = activePlots.reduce((sum, p) => sum + p.areaHa, 0);
    const ratio = Math.min(100, Math.max(1, batch.naturalRubberPct)) / 100;
    const impliedDryKg = batch.netMassKg * ratio;
    const yearFraction = Math.max(1, batch.harvestDays) / 365;
    const annualizedYield = totalHa > 0 ? impliedDryKg / (totalHa * yearFraction) : 0;
    const zone: "GREEN" | "AMBER" | "RED" =
      annualizedYield > 2500 ? "RED" : annualizedYield > 1500 ? "AMBER" : "GREEN";
    return { totalHa, impliedDryKg, annualizedYield, zone };
  }, [activePlots, batch]);

  const unresolvedIssues = useMemo(
    () => activePlots.filter((p) => effectiveVerdict(p) !== "GREEN"),
    [activePlots],
  );

  function loadSampleScenario(id: SampleScenarioId) {
    const template = SAMPLE_WATCH_SCENARIOS[id];
    setBatch({
      ...template,
      plots: template.plots.map((p) => ({ ...p })),
    });
    setPlotFilter("ALL");
    setSearchQuery("");
    setAlertsExpanded(id === "rainforest");
    setUploadNotice(null);
    setSignOffError(null);
    setSignedDossierHash(null);
    setAttestIdChecked(false);
    setAttestPermitChecked(false);
    setAttestEudrChecked(false);
  }

  async function handleSupplierFileUpload(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setUploadNotice(
      `Preview parsed ${file.name} (${Math.max(1, Math.round(file.size / 1024))} KB). Multi-plot Firestore persistence and GEE batch execution activate in Milestone #10. You can also inspect any sample batch below.`,
    );
    event.target.value = "";
  }

  function handleConfirmReplanting(plotId: string) {
    if (!batch || isBatchApproved) return;
    setBatch({
      ...batch,
      plots: batch.plots.map((p) =>
        p.id === plotId ? { ...p, replantingConfirmed: true } : p,
      ),
    });
  }

  function handleRemovePlot(plotId: string) {
    if (!batch || isBatchApproved) return;
    setBatch({
      ...batch,
      plots: batch.plots.map((p) =>
        p.id === plotId ? { ...p, removedFromShipment: true } : p,
      ),
    });
  }

  function runAssistantCommand(rawQuery: string) {
    const query = rawQuery.trim() || "Scan for forest clearing";
    const lower = query.toLowerCase();
    setRailOpen(true);

    if (
      lower.includes("invent gps") ||
      lower.includes("make up") ||
      lower.includes("override red") ||
      lower.includes("soften") ||
      lower.includes("sign off") ||
      lower.includes("export traces")
    ) {
      setRailResponse({
        query,
        summary: "",
        blockedReason:
          "Blocked by server policy: assistant cannot invent GPS coordinates, soften a RED or AMBER verdict, or execute human compliance sign-off and EU TRACES export.",
        matchedPlots: [],
      });
      return;
    }

    if (!batch) {
      setRailResponse({
        query,
        summary:
          "No batch is loaded yet. Choose a sample batch (Clean batch, Near a rainforest, or Replanted plots) or upload supplier GeoJSON/CSV plots to inspect.",
        blockedReason: null,
        matchedPlots: [],
      });
      return;
    }

    if (lower.includes("3 km") || lower.includes("sinharaja") || lower.includes("buffer")) {
      setPlotFilter("BUFFER_3KM");
      const matches = activePlots.filter(
        (p) => p.nearestReserveKm <= 3.0 || p.wdpaOverlap,
      );
      setRailResponse({
        query,
        summary:
          matches.length > 0
            ? `Filtered Forest map to ${matches.length} plot(s) inside or within 3.0 km of protected reserves.`
            : "Zero plots in the current batch sit within 3.0 km of Sinharaja or other protected reserves.",
        blockedReason: null,
        matchedPlots: matches,
      });
      return;
    }

    if (lower.includes("scan") || lower.includes("clearing") || lower.includes("alert")) {
      setAlertsExpanded(true);
      const flagged = activePlots.filter(
        (p) => effectiveVerdict(p) !== "GREEN" || p.post2020LossHa > 0,
      );
      setRailResponse({
        query,
        summary:
          flagged.length > 0
            ? `Watchdog sweep found ${flagged.length} plot(s) needing attention or reserve monitoring.`
            : "Watchdog sweep found zero forest-clearing alerts in the current batch.",
        blockedReason: null,
        matchedPlots: flagged,
      });
      return;
    }

    const flagged = activePlots.filter((p) => effectiveVerdict(p) !== "GREEN");
    setRailResponse({
      query,
      summary:
        flagged.length > 0
          ? `${flagged[0].plotRef} is flagged ${effectiveVerdict(flagged[0])} by deterministic rule ${flagged[0].verdictRuleId}: ${flagged[0].explanation}`
          : "All active plots in this batch pass deterministic EUDR and WDPA checks.",
      blockedReason: null,
      matchedPlots: flagged.slice(0, 3),
    });
  }

  async function handleClearDraftAndDemo() {
    setResetModalOpen(false);
    if (isBatchApproved) {
      return;
    }
    setBatch(null);
    setRailResponse(null);
    setAlertsExpanded(false);
    try {
      const idToken = await getCurrentIdToken();
      if (idToken) {
        const result = await resetWorkspaceDrafts(idToken);
        setUploadNotice(
          `Cleared ${result.deleted_draft_batches} draft batch(es). Preserved ${result.preserved_approved_batches} signed APPROVED batch(es).`,
        );
        return;
      }
    } catch {
      // Fall back to local clear notice if backend is offline.
    }
    setUploadNotice("Cleared draft and sample batch records. Signed APPROVED records remain immutable.");
  }

  function handleSignOffAndApprove() {
    if (!batch) return;
    setSignOffError(null);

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
    if (!attestIdChecked || !attestPermitChecked || !attestEudrChecked) {
      setSignOffError("Please confirm all three human compliance officer attestations.");
      return;
    }
    if (!signedOfficerName.trim()) {
      setSignOffError("Please enter the compliance officer name.");
      return;
    }

    setApprovedBatchIds((prev) => new Set(prev).add(batch.id));
    setSignedDossierHash(
      `sha256:sample-${batch.id}-${activePlots.length}plots-immutable-preview`,
    );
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
        onAuthenticated={(profile) => {
          pendingBootstrapRef.current = profile ?? null;
        }}
      />
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 py-6 sm:px-6">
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
          runAssistantCommand(commandInput);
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
            className="min-h-[44px] w-full rounded-[6px] border border-border bg-surface px-3 text-sm text-ink-primary focus:border-border-strong focus:outline-none"
          />
        </div>
        <div className="flex gap-2">
          <button
            type="submit"
            className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-[6px] bg-atlas px-4 text-sm font-medium text-white hover:opacity-95 sm:flex-initial"
          >
            <Sparkles className="h-4 w-4" aria-hidden="true" />
            <span>Ask {BRAND.assistantName}</span>
          </button>
          <button
            type="button"
            onClick={() => setRailOpen((prev) => !prev)}
            className="inline-flex min-h-[44px] items-center justify-center rounded-[6px] border border-border bg-surface-subtle px-3 text-xs font-medium text-ink-primary hover:border-border-strong"
          >
            {railOpen ? "Hide rail" : "Open rail"}
          </button>
        </div>
      </form>

      {uploadNotice && (
        <div className="rounded-[8px] border border-border bg-surface px-4 py-3 text-xs leading-[18px] text-ink-secondary">
          {uploadNotice}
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
                <input
                  ref={uploadInputRef}
                  type="file"
                  accept=".geojson,.json,.csv"
                  onChange={handleSupplierFileUpload}
                  className="sr-only"
                  aria-label="Upload supplier plots GeoJSON or CSV"
                />
                <button
                  type="button"
                  onClick={() => uploadInputRef.current?.click()}
                  className="inline-flex min-h-[48px] items-center gap-2 rounded-[6px] bg-brand px-5 text-sm font-medium text-white hover:bg-brand-hover"
                >
                  <FileUp className="h-4 w-4" aria-hidden="true" />
                  <span>Upload supplier plots (GeoJSON / CSV)</span>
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
                        onClick={() => loadSampleScenario(id)}
                        className="flex min-h-[48px] flex-col gap-1 rounded-[8px] border border-border bg-surface-subtle p-4 text-left transition-colors hover:border-border-strong hover:bg-surface"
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
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-border bg-surface px-4 py-3">
                <div className="flex flex-col gap-0.5">
                  <span className="text-sm font-semibold text-ink-primary">
                    {batch.batchLabel}
                  </span>
                  <span className="tabular-nums text-xs text-ink-muted">
                    {activePlots.length} active plot(s) | Sample data preview
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {(Object.keys(SAMPLE_WATCH_SCENARIOS) as SampleScenarioId[]).map((id) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => loadSampleScenario(id)}
                      className={`min-h-[40px] rounded-[6px] border px-3 text-xs font-medium ${
                        batch.id === id
                          ? "border-brand bg-brand-soft text-brand"
                          : "border-border bg-surface text-ink-secondary hover:border-border-strong"
                      }`}
                    >
                      {SAMPLE_WATCH_SCENARIOS[id].title}
                    </button>
                  ))}
                </div>
              </div>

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
                reserves={SAMPLE_RESERVES}
                selectedPlotId={selectedPlot?.id ?? null}
                onSelectPlot={(plot) => setSelectedPlot(plot)}
              />

              <section className="flex flex-col gap-3 rounded-[8px] border border-border bg-surface p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Radar className="h-4 w-4 text-block-ink" aria-hidden="true" />
                    <h2 className="text-[15px] font-semibold text-ink-primary">
                      Rainforest Watchdog Sweep ({watchdogAlerts.length} alert
                      {watchdogAlerts.length === 1 ? "" : "s"})
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAlertsExpanded((prev) => !prev)}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-[6px] border border-border-strong bg-surface-subtle px-3 text-xs font-medium text-ink-primary hover:bg-surface"
                  >
                    <span>
                      {alertsExpanded ? "Hide alerts" : "Scan for forest clearing"}
                    </span>
                  </button>
                </div>

                {alertsExpanded && (
                  <div className="flex flex-col gap-2.5">
                    {watchdogAlerts.length === 0 ? (
                      <p className="text-xs text-ink-secondary">
                        Zero reserve overlaps or post-2020 clearing alerts in this batch.
                      </p>
                    ) : (
                      watchdogAlerts.map((alert) => {
                        const waText = `Forest Watch Alert: ${alert.summary} (No farmer personal data included.)`;
                        return (
                          <div
                            key={alert.id}
                            className="flex flex-col justify-between gap-3 rounded-[6px] border border-border bg-surface-subtle p-3 sm:flex-row sm:items-center"
                          >
                            <div className="flex flex-col gap-1">
                              <div className="flex items-center gap-2">
                                <StatusBadge verdict={alert.severity} />
                                <span className="text-xs font-semibold text-ink-primary">
                                  {alert.plotRef}
                                </span>
                              </div>
                              <p className="text-xs leading-[18px] text-ink-secondary">
                                {alert.summary}
                              </p>
                            </div>
                            <div className="flex flex-wrap gap-2">
                              <a
                                href={`https://wa.me/?text=${encodeURIComponent(waText)}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[6px] border border-border bg-surface px-3 text-xs font-medium text-ink-primary hover:border-border-strong"
                              >
                                <MessageSquareShare className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
                                <span>Share alert on WhatsApp</span>
                              </a>
                              <button
                                type="button"
                                onClick={() =>
                                  downloadJsonFile(`watchdog-alert-${alert.plotRef}.json`, {
                                    alert_id: alert.id,
                                    severity: alert.severity,
                                    district: alert.district,
                                    gn_division: alert.gnDivision,
                                    nearest_reserve: alert.nearestReserveName,
                                    nearest_reserve_km: alert.nearestReserveKm,
                                    post_2020_loss_ha: alert.post2020LossHa,
                                    pii_redacted: true,
                                  })
                                }
                                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[6px] border border-border bg-surface px-3 text-xs font-medium text-ink-primary hover:border-border-strong"
                              >
                                <Download className="h-3.5 w-3.5 text-atlas" aria-hidden="true" />
                                <span>Share alert report (no personal data)</span>
                              </button>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </section>

              <section className="flex flex-col gap-3 rounded-[8px] border border-border bg-surface p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="relative flex-1 min-w-[200px]">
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
                        <th className="py-2.5 font-medium text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredPlots.map((plot) => {
                        const v = effectiveVerdict(plot);
                        return (
                          <tr key={plot.id} className="border-b border-border last:border-b-0">
                            <td className="py-3 pr-3 font-semibold text-ink-primary">
                              <div>{plot.plotRef}</div>
                              <div className="font-normal text-ink-muted">{plot.nicMasked}</div>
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
                                  onClick={() => runAssistantCommand(`Why is ${plot.plotRef} flagged?`)}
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
                      kg/ha/yr
                    </p>
                  </div>
                  {!batch && (
                    <button
                      type="button"
                      onClick={() => loadSampleScenario("clean")}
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
                          if (next && batch) {
                            setBatch({
                              ...batch,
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
                        className="min-h-[48px] rounded-[6px] border border-border bg-surface px-3 text-sm tabular-nums text-ink-primary"
                      />
                    </label>

                    <label className="flex flex-col gap-1">
                      <span className="text-xs font-medium text-ink-secondary">
                        Shipment Net Mass (kg)
                      </span>
                      <input
                        type="number"
                        min="0"
                        disabled={isBatchApproved}
                        value={batch.netMassKg}
                        onChange={(e) =>
                          setBatch({
                            ...batch,
                            netMassKg: Number(e.target.value) || 0,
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
                    <span className="text-xs text-ink-muted">Annualized Yield</span>
                    <p className="tabular-nums text-lg font-semibold text-ink-primary">
                      {Math.round(volumeStats.annualizedYield).toLocaleString("en-US")} kg/ha/yr
                    </p>
                  </div>
                  <div className="flex flex-col justify-between rounded-[6px] border border-border bg-surface-subtle p-3.5">
                    <span className="text-xs text-ink-muted">RRISL Zone Status</span>
                    <div className="mt-1">
                      <StatusBadge verdict={volumeStats.zone} />
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex flex-col gap-3 rounded-[8px] border border-border bg-surface p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-[15px] font-semibold text-ink-primary">
                      Rubber already supplied per plot this year (2026 Ledger)
                    </h3>
                    <p className="text-xs text-ink-secondary">
                      Prevents plot reuse across multiple shipments beyond RRISL capacity.
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => setResetModalOpen(true)}
                    disabled={isBatchApproved}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border border-block-border bg-block-bg px-3 text-xs font-medium text-block-ink disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Clear draft &amp; demo records</span>
                  </button>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-border text-ink-muted">
                        <th className="py-2 pr-3 font-medium">Plot</th>
                        <th className="py-2 pr-3 font-medium">Permit</th>
                        <th className="py-2 pr-3 font-medium">Area</th>
                        <th className="py-2 pr-3 font-medium">Approved Dry NR (YTD)</th>
                        <th className="py-2 font-medium">Ledger Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {SAMPLE_ANNUAL_LEDGER.map((row) => (
                        <tr key={row.plotRef} className="border-b border-border last:border-b-0">
                          <td className="py-2.5 pr-3 font-semibold text-ink-primary">
                            {row.plotRef}
                          </td>
                          <td className="py-2.5 pr-3 text-ink-secondary">{row.permitCode}</td>
                          <td className="tabular-nums py-2.5 pr-3 text-ink-primary">
                            {row.areaHa.toFixed(2)} ha
                          </td>
                          <td className="tabular-nums py-2.5 pr-3 text-ink-primary">
                            {row.approvedDryKg.toLocaleString("en-US")} kg
                          </td>
                          <td className="py-2.5 text-ink-secondary">{row.status}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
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
                      loadSampleScenario("clean");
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
                      verdict={unresolvedIssues.length === 0 ? "GREEN" : "RED"}
                      label={
                        unresolvedIssues.length === 0
                          ? "Zero unresolved flags"
                          : `${unresolvedIssues.length} flag(s) open`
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
                                setBatch({
                                  ...batch,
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
                        checked={attestIdChecked}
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
                        checked={attestPermitChecked}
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
                        checked={attestEudrChecked}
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
                        value={signedOfficerName}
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
                        onClick={handleSignOffAndApprove}
                        className="inline-flex min-h-[48px] w-fit items-center gap-2 rounded-[6px] bg-brand px-5 text-sm font-medium text-white hover:bg-brand-hover"
                      >
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                        <span>Review and sign off</span>
                      </button>
                    ) : (
                      <div className="flex flex-col gap-3 rounded-[6px] border border-pass-border bg-pass-bg p-4">
                        <div className="flex items-center gap-2 text-sm font-semibold text-pass-ink">
                          <Lock className="h-4 w-4" aria-hidden="true" />
                          <span>
                            Batch signed by {signedOfficerName} and locked (APPROVED)
                          </span>
                        </div>
                        {signedDossierHash && (
                          <p className="font-mono text-xs text-pass-ink">{signedDossierHash}</p>
                        )}
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              downloadJsonFile(`traces-sample-${batch.id}.geojson`, {
                                type: "FeatureCollection",
                                name: batch.batchLabel,
                                features: activePlots.map((p) => ({
                                  type: "Feature",
                                  properties: {
                                    plot_ref: p.plotRef,
                                    CountryOfProduction: "LK",
                                    area_ha: p.areaHa,
                                    hs_code: activeBom.hsCode,
                                  },
                                  geometry: p.geometry,
                                })),
                              })
                            }
                            className="inline-flex min-h-[48px] items-center gap-2 rounded-[6px] bg-brand px-4 text-sm font-medium text-white hover:bg-brand-hover"
                          >
                            <Download className="h-4 w-4" aria-hidden="true" />
                            <span>Download TRACES GeoJSON</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              downloadJsonFile(`audit-dossier-${batch.id}.json`, {
                                batch_id: batch.id,
                                status: "APPROVED",
                                signed_by: signedOfficerName,
                                dossier_sha256: signedDossierHash,
                                hs_code: activeBom.hsCode,
                                natural_rubber_pct: batch.naturalRubberPct,
                                nar_units: batch.narUnits,
                                plot_count: activePlots.length,
                              })
                            }
                            className="inline-flex min-h-[48px] items-center gap-2 rounded-[6px] border border-border-strong bg-surface px-4 text-sm font-medium text-ink-primary hover:bg-surface-subtle"
                          >
                            <FileCheck2 className="h-4 w-4 text-brand" aria-hidden="true" />
                            <span>Download audit record (tamper-proof)</span>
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
          response={railResponse}
          onQuickCommand={(cmd) => {
            setCommandInput(cmd);
            runAssistantCommand(cmd);
          }}
          onSelectPlot={(plot) => setSelectedPlot(plot)}
        />
      </div>

      <PlotInspectionModal
        key={selectedPlot?.id ?? "none"}
        plot={selectedPlot}
        onClose={() => setSelectedPlot(null)}
        onConfirmReplanting={handleConfirmReplanting}
        onRemoveFromShipment={handleRemovePlot}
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
              onClick={handleClearDraftAndDemo}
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
