"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowCounterClockwise,
  ArrowsInLineHorizontal,
  ArrowsOutLineHorizontal,
  BookOpenText,
  CaretDown,
  CaretLeft,
  CaretRight,
  ChartDonut,
  Check,
  CheckCircle,
  Clock,
  Copy,
  CrosshairSimple,
  DotsThree,
  Export,
  FileArrowDown,
  FileCsv,
  FileText,
  House,
  List,
  ListBullets,
  LockSimple,
  MagnifyingGlass,
  MapPinArea,
  MapTrifold,
  Minus,
  PencilSimple,
  Plant,
  Plus,
  Printer,
  Scales,
  Scan,
  ShieldCheck,
  SidebarSimple,
  SignOut,
  Siren,
  Stack,
  StackSimple,
  Translate,
  Trash,
  TreeEvergreen,
  UploadSimple,
  UserCircle,
  WarningCircle,
  WarningOctagon,
  WhatsappLogo,
  XCircle,
} from "@phosphor-icons/react";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import { IconButton } from "@/components/kit/Button";
import { Chip } from "@/components/kit/Chip";
import { CountUpNumber } from "@/components/kit/CountUpNumber";
import { DialogModal } from "@/components/kit/DialogModal";
import { LogoMark } from "@/components/kit/LogoMark";
import { Panel } from "@/components/kit/Panel";
import { usePanelSize } from "@/components/kit/usePanelSize";
import { PopoverMenu } from "@/components/kit/PopoverMenu";
import { SegmentedControl } from "@/components/kit/SegmentedControl";
import { StatusBanner } from "@/components/kit/StatusBanner";
import { useToast } from "@/components/kit/ToastProvider";
import { BottomSheetHandle, useBottomSheet } from "@/components/kit/useBottomSheet";
import { ProfileOrganisationCard } from "@/components/profile/ProfileOrganisationCard";
import { AppRail, type AppRailItem } from "@/components/shell/AppRail";
import { AssistantOrb, type AssistantOrbState } from "@/components/shell/AssistantOrb";
import {
  AssistantPanel,
  type AssistantFocusedPlot,
  type AssistantProactiveOpener,
  type AssistantSuggestion,
} from "@/components/shell/AssistantPanel";
import AddPlotPanel from "@/components/watch/AddPlotPanel";
import ExportSignOffView from "@/components/watch/ExportSignOffView";
import PlotDetailPanel from "@/components/watch/PlotDetailPanel";
import UploadPlotsModal from "@/components/watch/UploadPlotsModal";
import VolumeChecksView from "@/components/watch/VolumeChecksView";
import WatchAuthGate from "@/components/watch/WatchAuthGate";
import type {
  WatchDraftMode,
  WatchMapHandle,
} from "@/components/watch/WatchForestMap";
import WatchMiniMap from "@/components/watch/WatchMiniMap";
import { BRAND } from "@/config/brand";
import {
  ApiError,
  appendPlotsToBatch,
  bootstrapWorkspace,
  createWorkspaceBatch,
  deleteWorkspaceBatch,
  duplicateWorkspaceBatch,
  exportBatchDossier,
  exportBatchTraces,
  fetchAtlasGroupOpener,
  fetchBatchReserves,
  fetchBatchStatus,
  fetchNearbyReserves,
  fetchWorkspaceLedger,
  inspectPlotFieldPhoto,
  listWorkspaceBatches,
  refreshPlotImagery,
  renameWorkspaceBatch,
  resetWorkspaceDrafts,
  resolveBatchPlot,
  runWatchdogSweep,
  signOffBatch,
  startBatchAudit,
  updateBatchCustoms,
  type AnnualLedgerEntry,
  type AtlasDraftPlotsReview,
  type AtlasGroupOpenerResponse,
  type AtlasUiAction,
  type BatchAuditRequestPayload,
  type BatchSummaryItem,
  type GeoJsonGeometry,
  type LanguageCode,
  type PhotoInspectionResponse,
  type ReserveFeatureCollection,
  type WatchdogAlertItem,
  type WorkspaceOrgType,
  type WorkspaceProfile,
  type WorkspaceProfileSummary,
} from "@/lib/api";
import {
  buildSampleBatchAuditRequest,
  buildSamplePlotsCsv,
  buildSinglePlotFeature,
  mapBatchStatusToViewModel,
  mergePlotImageryThumbnails,
  type SinglePlotRelayInput,
  type WatchBatchView,
} from "@/lib/batchUpload";
import {
  getCurrentIdToken,
  signOutUser,
  subscribeAuthState,
  type AuthSessionUser,
} from "@/lib/firebaseAuth";
import {
  buildPrintableSignedBatchAuditReportHtml,
  buildPrintableWatchdogSummaryHtml,
  buildWatchdogSummaryData,
  buildWatchdogSummaryPlainText,
  downloadBlobFile,
  printHtmlDocument,
} from "@/lib/landReport";
import {
  captureBestGpsReading,
  type ClientActionRegistry,
} from "@/lib/atlasActionExecutor";
import { buildLocalWatchOpener } from "@/lib/atlasFormatting";
import { buildPointGeometry, getGeometryCenter } from "@/lib/geo";
import { interpolate } from "@/lib/i18n";
import {
  applyFillAddPlotAction,
  buildWatchAddPlotScreenContext,
  EMPTY_ADD_PLOT_DRAFT,
  type AddPlotDraftState,
} from "@/lib/watchAddPlot";
import {
  deriveWatchdogAlerts,
  SAMPLE_RESERVES,
  SAMPLE_WATCH_SCENARIOS,
  type SampleScenarioId,
  type WatchPlotRecord,
} from "@/lib/sampleWatchData";

const WatchForestMap = dynamic(
  () => import("@/components/watch/WatchForestMap"),
  {
    ssr: false,
    loading: () => (
      <div className="stage">
        <div className="h-full w-full bg-[#132219]" />
      </div>
    ),
  },
);

type WatchView = "map" | "volume" | "export";
type PlotFilter = "all" | "pass" | "review" | "block" | "near";
type LeftMode = "list" | "detail" | "add";

function effectiveVerdict(plot: WatchPlotRecord) {
  if (plot.replantingConfirmed && plot.verdict === "AMBER") return "GREEN" as const;
  return plot.verdict;
}

function statusKeyOf(plot: WatchPlotRecord): "pass" | "review" | "block" {
  const v = effectiveVerdict(plot);
  if (v === "GREEN") return "pass";
  if (v === "AMBER") return "review";
  return "block";
}

function statusLabelOf(key: "pass" | "review" | "block"): string {
  if (key === "pass") return "Ready";
  if (key === "review") return "Review";
  return "Not ready";
}

function getInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "CW";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

function formatCheckedLabel(iso?: string | null): string {
  if (!iso) return "just now";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "just now";
  return dt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function localScenarioToView(id: SampleScenarioId): WatchBatchView {
  const template = SAMPLE_WATCH_SCENARIOS[id];
  const plots = template.plots.map((p) => ({ ...p }));
  let greenHa = 0;
  let clearingHa = 0;
  let insideProtectedHa = 0;
  let unresolvedRed = 0;
  let unresolvedAmber = 0;
  let totalHa = 0;
  for (const p of plots) {
    totalHa += p.areaHa;
    if (p.wdpaOverlap) insideProtectedHa += p.areaHa;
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
    createdAt: new Date().toISOString(),
    completedAt: new Date().toISOString(),
    dossierSha256: null,
    errorMessage: null,
    kpis: {
      forest_free_verified_ha: Math.round(greenHa * 100) / 100,
      forest_clearing_found_ha: Math.round(clearingHa * 100) / 100,
      inside_protected_forest_ha: Math.round(insideProtectedHa * 100) / 100,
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

function PlotThumbSvg({ plot }: { plot: WatchPlotRecord }) {
  const st = statusKeyOf(plot);
  const stroke =
    st === "pass" ? "#3FD08A" : st === "review" ? "#F5B53C" : "#FF5A4C";
  if (plot.geometry.type === "Point") {
    return (
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle
          cx="50"
          cy="50"
          r="22"
          fill={stroke}
          fillOpacity="0.35"
          stroke={stroke}
          strokeWidth="6"
        />
      </svg>
    );
  }
  const ring =
    plot.geometry.type === "Polygon"
      ? plot.geometry.coordinates[0] ?? []
      : plot.geometry.coordinates[0]?.[0] ?? [];
  const lons = ring.map((pt) => pt[0]);
  const lats = ring.map((pt) => pt[1]);
  const minX = Math.min(...lons);
  const minY = Math.min(...lats);
  const span = Math.max(Math.max(...lons) - minX, Math.max(...lats) - minY, 0.0001);
  const pts = ring
    .map(([x, y]) => {
      const px = ((x - minX) / span) * 86 + 7;
      const py = 93 - ((y - minY) / span) * 86;
      return `${px.toFixed(1)},${py.toFixed(1)}`;
    })
    .join(" ");
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true">
      <polygon
        points={pts}
        fill={stroke}
        fillOpacity="0.35"
        stroke={stroke}
        strokeWidth="5"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function maskOfflineOwnerPii(raw: string): string {
  return raw
    .replace(/\b\d{12}\b/g, "[NIC masked]")
    .replace(/\b\d{9}[VvXx]\b/g, "[NIC masked]")
    .replace(/(?:\+94|0)[\s-]?(?:7\d|\d{2})[\s-]?\d{3}[\s-]?\d{4}\b/g, "[Phone masked]");
}

export default function ForestWatchClient() {
  const { lang, setLang, languages, messages } = useLanguage();
  const wm = messages.watch;
  const { showToast } = useToast();
  const { size: lpSize, setSize: setLpSize, restore: restoreLp } = usePanelSize("watch-list");
  const [quotaNotice, setQuotaNotice] = useState(false);

  const [authUser, setAuthUser] = useState<AuthSessionUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [idToken, setIdToken] = useState<string | null>(null);
  const [workspaceProfile, setWorkspaceProfile] = useState<WorkspaceProfile | null>(null);
  const pendingBootstrapRef = useRef<{
    org_name?: string;
    org_type?: WorkspaceOrgType;
  } | null>(null);

  const [activeView, setActiveView] = useState<WatchView>("map");
  const [leftMode, setLeftMode] = useState<LeftMode>("list");
  const [batch, setBatch] = useState<WatchBatchView | null>(null);
  const [workspaceBatches, setWorkspaceBatches] = useState<BatchSummaryItem[]>([]);
  const [reservesGeoJson, setReservesGeoJson] =
    useState<ReserveFeatureCollection>(SAMPLE_RESERVES);
  const [showReserves, setShowReserves] = useState(true);
  const [duplicating, setDuplicating] = useState(false);
  const [ledgerEntries, setLedgerEntries] = useState<AnnualLedgerEntry[]>([]);
  const [ledgerYear, setLedgerYear] = useState<number>(new Date().getUTCFullYear());

  const [selectedPlotId, setSelectedPlotId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [plotFilter, setPlotFilter] = useState<PlotFilter>("all");
  const [highlightedPlotIds, setHighlightedPlotIds] = useState<string[] | null>(
    null,
  );

  const [rcWide, setRcWide] = useState(false);
  const [sumCardMin, setSumCardMin] = useState(false);
  const [alertsCardMin, setAlertsCardMin] = useState(false);
  const [legendOpen, setLegendOpen] = useState(false);

  const [groupMenuOpen, setGroupMenuOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [moreMenuSource, setMoreMenuSource] = useState<"map" | "work">("map");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileLangMenuOpen, setMobileLangMenuOpen] = useState(false);
  const [isPhoneViewport, setIsPhoneViewport] = useState(false);
  const groupBtnRef = useRef<HTMLButtonElement | null>(null);
  const moreBtnMapRef = useRef<HTMLButtonElement | null>(null);
  const moreBtnWorkRef = useRef<HTMLButtonElement | null>(null);
  const mobileMenuBtnRef = useRef<HTMLButtonElement | null>(null);
  const lpPanelRef = useRef<HTMLElement | null>(null);
  const watchPageRef = useRef<HTMLDivElement | null>(null);
  const watchDockRef = useRef<HTMLDivElement | null>(null);

  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadFirstVisit, setUploadFirstVisit] = useState(false);
  const [draftPlotsReview, setDraftPlotsReview] =
    useState<AtlasDraftPlotsReview | null>(null);
  const [isOffline, setIsOffline] = useState(false);

  const [newGroupOpen, setNewGroupOpen] = useState(false);
  const [newGroupInput, setNewGroupInput] = useState("");
  const [newGroupThenAdd, setNewGroupThenAdd] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameInput, setRenameInput] = useState("");
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [profileSummary, setProfileSummary] = useState<WorkspaceProfileSummary | null>(null);
  const [dialogBusy, setDialogBusy] = useState(false);

  const [addWay, setAddWay] = useState<"gps" | "pin" | "draw" | "file">("pin");
  const [addPlotDraft, setAddPlotDraft] = useState<AddPlotDraftState>(EMPTY_ADD_PLOT_DRAFT);
  const [draftMode, setDraftMode] = useState<WatchDraftMode>("idle");
  const [draftGeometry, setDraftGeometry] = useState<GeoJsonGeometry | null>(null);
  const [draftVertexCount, setDraftVertexCount] = useState(0);
  const [draftEstimatedHa, setDraftEstimatedHa] = useState<number | null>(null);
  const [addedRelayCount, setAddedRelayCount] = useState(0);
  const [addSaving, setAddSaving] = useState(false);

  const [watchdogScanning, setWatchdogScanning] = useState(false);
  const [watchdogAlerts, setWatchdogAlerts] = useState<WatchdogAlertItem[] | null>(null);
  const [customsSaving, setCustomsSaving] = useState(false);
  const [signing, setSigning] = useState(false);
  const [signOffError, setSignOffError] = useState<string | null>(null);
  const [exportBusy, setExportBusy] = useState(false);

  const [cmdInput, setCmdInput] = useState("");
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantInitialPrompt, setAssistantInitialPrompt] = useState<string | null>(
    null,
  );
  const [assistantFocusedPlotId, setAssistantFocusedPlotId] = useState<string | null>(null);
  const [plotFocusDismissed, setPlotFocusDismissed] = useState(false);
  const [groupOpener, setGroupOpener] = useState<{
    lang: LanguageCode;
    data: AtlasGroupOpenerResponse;
  } | null>(null);
  const [assistantOrbState, setAssistantOrbState] =
    useState<AssistantOrbState>("idle");

  const mapHandleRef = useRef<WatchMapHandle | null>(null);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const attemptedImageryRef = useRef<Set<string>>(new Set());
  const inFlightImageryRef = useRef<Set<string>>(new Set());
  const [refreshingImageryByKey, setRefreshingImageryByKey] = useState<Record<string, boolean>>({});
  const selectedPlotIdRef = useRef<string | null>(null);
  selectedPlotIdRef.current = selectedPlotId;
  const screenContextRef = useRef<Record<string, unknown>>({});
  const isLockedRef = useRef(false);
  const batchRef = useRef<WatchBatchView | null>(null);
  batchRef.current = batch;

  const isAuthenticated = Boolean(authUser);

  const lpSheet = useBottomSheet({
    panelRef: lpPanelRef,
    active: isAuthenticated,
    start: 1,
    snaps: () => {
      const top = 56;
      const nav = 58;
      return [
        134,
        Math.round((window.innerHeight - top - nav) * 0.5),
        window.innerHeight - top - nav - 6,
      ];
    },
    onChange: (idx, height) => {
      if (typeof window === "undefined") return;
      if (window.innerWidth <= 760) {
        document.documentElement.style.setProperty("--watch-sheet", `${height}px`);
        if (idx < 2 && !selectedPlotIdRef.current) {
          if (fitTimerRef.current) clearTimeout(fitTimerRef.current);
          fitTimerRef.current = setTimeout(() => {
            mapHandleRef.current?.fitPlots();
          }, 380);
        }
      } else {
        document.documentElement.style.removeProperty("--watch-sheet");
      }
    },
    dragAriaLabel: messages.common.dragToResize,
  });

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopPolling();
      if (fitTimerRef.current) {
        clearTimeout(fitTimerRef.current);
        fitTimerRef.current = null;
      }
      if (typeof document !== "undefined") {
        document.documentElement.style.removeProperty("--watch-sheet");
      }
    };
  }, [stopPolling]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(max-width:760px)");
    const sync = () => setIsPhoneViewport(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined" || !isAuthenticated) return;
    const dock = watchDockRef.current;
    const page = watchPageRef.current;
    if (!dock || !page) return;
    const syncDockHeight = () => {
      if (window.innerWidth <= 760) {
        page.style.removeProperty("--watch-dock-h");
        return;
      }
      const cs = window.getComputedStyle(dock);
      const h =
        cs.display === "contents" ||
        cs.display === "none" ||
        cs.visibility === "hidden"
          ? 44
          : Math.max(44, Math.ceil(dock.getBoundingClientRect().height));
      page.style.setProperty("--watch-dock-h", `${h}px`);
    };
    syncDockHeight();
    window.addEventListener("resize", syncDockHeight);
    if (typeof ResizeObserver === "undefined") {
      return () => window.removeEventListener("resize", syncDockHeight);
    }
    const ro = new ResizeObserver(syncDockHeight);
    ro.observe(dock);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", syncDockHeight);
    };
  }, [isAuthenticated, lpSize, assistantOpen, activeView, lang]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    setIsOffline(!window.navigator.onLine);
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  useEffect(() => {
    const unsubscribe = subscribeAuthState((user) => {
      setAuthUser(user);
      setAuthLoading(false);
    });
    return () => unsubscribe();
  }, []);

  const isLocked = batch?.status === "APPROVED";
  isLockedRef.current = Boolean(isLocked);

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.body.classList.toggle("app", isAuthenticated);
    document.body.classList.toggle("work", isAuthenticated && activeView !== "map");
    document.body.classList.toggle("approved", isAuthenticated && Boolean(isLocked));
    return () => {
      document.body.classList.remove("app", "work", "approved");
    };
  }, [isAuthenticated, activeView, isLocked]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const stored = window.localStorage.getItem("cnp.rc-wide");
      if (stored === "true") setRcWide(true);
    } catch {
      // Ignore storage failures.
    }
  }, []);

  const toggleRcWide = () => {
    setRcWide((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("cnp.rc-wide", String(next));
      } catch {
        // Ignore storage failures.
      }
      return next;
    });
  };

  const refreshBatchReserves = useCallback(async (token: string, batchId: string) => {
    try {
      const reserves = await fetchBatchReserves(token, batchId);
      if (!mountedRef.current) return;
      setReservesGeoJson(reserves.features.length > 0 ? reserves : SAMPLE_RESERVES);
    } catch {
      if (!mountedRef.current) return;
      setReservesGeoJson(SAMPLE_RESERVES);
    }
  }, []);

  const refreshWorkspaceSummary = useCallback(async (token: string) => {
    const [batchesList, ledgerRes] = await Promise.all([
      listWorkspaceBatches(token, 25, 0),
      fetchWorkspaceLedger(token),
    ]);
    if (!mountedRef.current) return batchesList;
    setWorkspaceBatches(batchesList);
    setLedgerEntries(ledgerRes.entries);
    setLedgerYear(ledgerRes.year);
    return batchesList;
  }, []);

  const loadBatchById = useCallback(
    async (
      token: string,
      batchId: string,
      options?: { wasPolling?: boolean; onFinished?: () => void },
    ) => {
      stopPolling();
      const statusRes = await fetchBatchStatus(token, batchId);
      if (!mountedRef.current) return;
      const view = mapBatchStatusToViewModel(statusRes);
      setBatch(view);

      if (statusRes.status === "PROCESSING") {
        pollTimerRef.current = setTimeout(() => {
          if (!mountedRef.current) return;
          void (async () => {
            try {
              const latestToken = (await getCurrentIdToken()) || token;
              if (!mountedRef.current) return;
              await loadBatchById(latestToken, batchId, {
                wasPolling: true,
                onFinished: options?.onFinished,
              });
            } catch {
              // Stop polling quietly on transient disconnect.
            }
          })();
        }, 700);
        return;
      }

      if (options?.wasPolling) {
        try {
          const refreshed = await listWorkspaceBatches(token, 25, 0);
          if (!mountedRef.current) return;
          setWorkspaceBatches(refreshed);
        } catch {
          // Non-blocking list refresh.
        }
        options?.onFinished?.();
      }

      await refreshBatchReserves(token, batchId);
    },
    [refreshBatchReserves, stopPolling],
  );

  useEffect(() => {
    if (!authUser) {
      stopPolling();
      setIdToken(null);
      setWorkspaceProfile(null);
      setBatch(null);
      setWorkspaceBatches([]);
      setLedgerEntries([]);
      setUploadOpen(false);
      attemptedImageryRef.current.clear();
      inFlightImageryRef.current.clear();
      setRefreshingImageryByKey({});
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const token = await getCurrentIdToken();
        if (!token || cancelled) return;
        setIdToken(token);
        const pending = pendingBootstrapRef.current ?? undefined;
        pendingBootstrapRef.current = null;
        const res = await bootstrapWorkspace(token, pending);
        if (cancelled) return;
        setWorkspaceProfile(res.workspace);

        const list = await refreshWorkspaceSummary(token);
        if (cancelled) return;
        if (list.length > 0) {
          await loadBatchById(token, list[0].batch_id);
          setUploadOpen(false);
        } else {
          setBatch(null);
          setUploadFirstVisit(true);
          setUploadOpen(true);
        }
      } catch {
        if (!cancelled) {
          showToast("Workspace sync will retry when the API is reachable.", "warning");
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [authUser, loadBatchById, refreshWorkspaceSummary, showToast, stopPolling]);

  const activePlots = useMemo(
    () => (batch ? batch.plots.filter((p) => !p.removedFromShipment) : []),
    [batch],
  );

  const activePlotReservesKey = useMemo(
    () =>
      activePlots
        .map((p) => `${p.id}:${p.geometry.type}:${JSON.stringify(p.geometry.coordinates)}`)
        .join("|"),
    [activePlots],
  );

  const activeBatchId = batch?.id ?? null;
  const activeBatchStatus = batch?.status ?? null;
  const activeBatchSynced = Boolean(batch?.isBackendSynced);

  useEffect(() => {
    if (!isAuthenticated || !activeBatchId || !activeBatchSynced) return;
    if (activeBatchStatus === "PROCESSING") return;
    let cancelled = false;
    void (async () => {
      const token = (await getCurrentIdToken()) || idToken;
      if (!token || cancelled || !mountedRef.current) return;
      await refreshBatchReserves(token, activeBatchId);
    })();
    return () => {
      cancelled = true;
    };
  }, [
    isAuthenticated,
    activeBatchId,
    activeBatchStatus,
    activeBatchSynced,
    activePlotReservesKey,
    idToken,
    refreshBatchReserves,
  ]);

  useEffect(() => {
    if (!isAuthenticated || leftMode !== "add" || !draftGeometry) return;
    let cancelled = false;
    const center = getGeometryCenter(draftGeometry);
    void (async () => {
      try {
        const nearby = await fetchNearbyReserves(center.lat, center.lon, 15);
        if (cancelled || !mountedRef.current || nearby.features.length === 0) return;
        setReservesGeoJson((prev) => {
          const seen = new Set<string>();
          const merged = [...prev.features, ...nearby.features].filter((feat) => {
            const p = (feat.properties || {}) as { site_id?: string | number; name?: string };
            const key = `${p.site_id ?? ""}:${p.name ?? ""}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          });
          return {
            type: "FeatureCollection",
            attribution: nearby.attribution || prev.attribution,
            features: merged.slice(0, 40),
          };
        });
      } catch {
        // Keep current reserves on transient lookup failure.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, leftMode, draftGeometry]);

  useEffect(() => {
    if (!isAuthenticated || activeView !== "volume" || isOffline) return;
    let cancelled = false;
    void (async () => {
      try {
        const token = (await getCurrentIdToken()) || idToken;
        if (!token || cancelled || !mountedRef.current) return;
        const ledgerRes = await fetchWorkspaceLedger(token);
        if (!cancelled && mountedRef.current) {
          setLedgerEntries(ledgerRes.entries);
          setLedgerYear(ledgerRes.year);
        }
      } catch {
        // Non-blocking refresh when opening Volume Checks.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, activeView, isOffline, idToken]);

  const selectedPlot = useMemo(
    () => activePlots.find((p) => p.id === selectedPlotId) ?? null,
    [activePlots, selectedPlotId],
  );

  const handleRefreshPlotImagery = useCallback(
    async (
      plotId: string,
      options?: { force?: boolean; manual?: boolean },
    ) => {
      const currentBatch = batchRef.current;
      if (
        !currentBatch ||
        !currentBatch.isBackendSynced ||
        currentBatch.status === "PROCESSING" ||
        isOffline
      ) {
        return;
      }
      const key = `${currentBatch.id}:${plotId}`;
      if (inFlightImageryRef.current.has(key)) {
        return;
      }
      inFlightImageryRef.current.add(key);
      attemptedImageryRef.current.add(key);
      setRefreshingImageryByKey((prev) => ({ ...prev, [key]: true }));
      try {
        const token = (await getCurrentIdToken()) || idToken;
        if (!token) {
          if (options?.manual) {
            showToast("Sign in to load satellite imagery.", "warning");
          }
          return;
        }
        const res = await refreshPlotImagery(
          currentBatch.id,
          plotId,
          { force: Boolean(options?.force) },
          token,
        );
        if (!mountedRef.current) return;
        setBatch((prev) => {
          if (!prev || prev.id !== currentBatch.id) return prev;
          const nextPlots = mergePlotImageryThumbnails(prev.plots, plotId, {
            thumb_2020_url: res.thumb_2020_url,
            thumb_2026_url: res.thumb_2026_url,
          });
          return nextPlots === prev.plots ? prev : { ...prev, plots: nextPlots };
        });
        if (options?.manual && !res.thumb_2020_url && !res.thumb_2026_url) {
          showToast("No clear satellite image available for this plot yet.", "info");
        }
      } catch (err) {
        if (!mountedRef.current) return;
        if (err instanceof ApiError && err.status === 429) {
          setQuotaNotice(true);
        }
        if (options?.manual) {
          showToast(
            err instanceof Error ? err.message : "Could not load satellite image.",
            "warning",
          );
        }
      } finally {
        inFlightImageryRef.current.delete(key);
        if (mountedRef.current) {
          setRefreshingImageryByKey((prev) => {
            if (!prev[key]) return prev;
            const next = { ...prev };
            delete next[key];
            return next;
          });
        }
      }
    },
    [idToken, isOffline, showToast],
  );

  useEffect(() => {
    if (
      leftMode !== "detail" ||
      !selectedPlot ||
      !batch ||
      !batch.isBackendSynced ||
      batch.isSample ||
      batch.status === "PROCESSING" ||
      isOffline
    ) {
      return;
    }
    if (selectedPlot.thumb2020Url && selectedPlot.thumb2026Url) {
      return;
    }
    const key = `${batch.id}:${selectedPlot.id}`;
    if (attemptedImageryRef.current.has(key) || inFlightImageryRef.current.has(key)) {
      return;
    }
    void handleRefreshPlotImagery(selectedPlot.id, { force: false, manual: false });
  }, [leftMode, selectedPlot, batch, isOffline, handleRefreshPlotImagery]);

  const flaggedPlotsCount = useMemo(
    () => activePlots.filter((p) => effectiveVerdict(p) !== "GREEN").length,
    [activePlots],
  );

  useEffect(() => {
    setPlotFocusDismissed(false);
  }, [selectedPlotId, batch?.id]);

  useEffect(() => {
    if (assistantFocusedPlotId && !activePlots.some((p) => p.id === assistantFocusedPlotId)) {
      setAssistantFocusedPlotId(null);
    }
  }, [activePlots, assistantFocusedPlotId]);

  useEffect(() => {
    setGroupOpener(null);
  }, [batch?.id, lang]);

  useEffect(() => {
    if (!assistantOpen || !batch || !batch.isBackendSynced || isOffline || !idToken) {
      return;
    }
    const controller = new AbortController();
    void fetchAtlasGroupOpener(idToken, {
      batchId: batch.id,
      language: lang,
      signal: controller.signal,
    })
      .then((res) => {
        if (!controller.signal.aborted && mountedRef.current) {
          setGroupOpener({ lang, data: res });
        }
      })
      .catch(() => {
        // Non-blocking: local opener fallback handles transient errors cleanly.
      });
    return () => {
      controller.abort();
    };
  }, [
    assistantOpen,
    batch,
    activePlots.length,
    flaggedPlotsCount,
    isOffline,
    idToken,
    lang,
  ]);

  const filteredPlots = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const idSet =
      highlightedPlotIds && highlightedPlotIds.length > 0
        ? new Set(highlightedPlotIds)
        : null;
    return activePlots.filter((plot) => {
      if (idSet && !idSet.has(plot.id)) return false;
      const sk = statusKeyOf(plot);
      if (plotFilter === "pass" && sk !== "pass") return false;
      if (plotFilter === "review" && sk !== "review") return false;
      if (plotFilter === "block" && sk !== "block") return false;
      if (plotFilter === "near" && plot.nearestReserveKm > 3.0 && !plot.wdpaOverlap) {
        return false;
      }
      if (!q) return true;
      return [
        plot.plotRef,
        plot.farmerName,
        plot.gnDivision,
        plot.dsDivision,
        plot.district,
        plot.permitCode || "",
      ]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [activePlots, highlightedPlotIds, plotFilter, searchQuery]);

  const kpis = useMemo(() => {
    let greenHa = 0;
    let insideProtectedHa = 0;
    let farmersKept = 0;
    let nearestName: string | null = null;
    for (const p of activePlots) {
      const v = effectiveVerdict(p);
      if (v === "GREEN") greenHa += p.areaHa;
      if (p.wdpaOverlap) {
        insideProtectedHa += p.areaHa;
        nearestName = nearestName || p.nearestReserveName;
      }
      if (p.replantingConfirmed) farmersKept += 1;
      if (v !== "GREEN" && !nearestName) {
        nearestName = p.nearestReserveName;
      }
    }
    return {
      forestFreeHa:
        batch?.isBackendSynced && batch.kpis
          ? batch.kpis.forest_free_verified_ha
          : Math.round(greenHa * 100) / 100,
      insideProtectedHa:
        batch?.isBackendSynced &&
        batch.kpis &&
        typeof batch.kpis.inside_protected_forest_ha === "number"
          ? batch.kpis.inside_protected_forest_ha
          : Math.round(insideProtectedHa * 100) / 100,
      farmersKept:
        batch?.isBackendSynced && batch.kpis
          ? batch.kpis.farmers_kept_selling
          : farmersKept,
      nearestName:
        batch?.kpis?.nearest_flagged_reserve_name || nearestName || "Sinharaja",
    };
  }, [activePlots, batch]);

  const displayedAlerts = useMemo<WatchdogAlertItem[]>(() => {
    if (watchdogAlerts !== null) return watchdogAlerts;
    if (!batch) return [];
    return deriveWatchdogAlerts(batch.plots).map((a) => {
      const plotId = a.id.replace(/^alert-/, "");
      const targetPlot = batch.plots.find((p) => p.id === plotId || p.plotRef === a.plotRef);
      const isGreenBuffer =
        a.severity !== "RED" &&
        a.post2020LossHa <= 0 &&
        Boolean(targetPlot && !targetPlot.wdpaOverlap && effectiveVerdict(targetPlot) === "GREEN");
      return {
        alert_id: a.id,
        batch_id: batch.id,
        batch_label: batch.batchLabel,
        plot_id: plotId,
        plot_ref: a.plotRef,
        severity: a.severity,
        is_buffer_monitoring: isGreenBuffer,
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
        },
      };
    });
  }, [batch, watchdogAlerts]);

  const computedProfileSummary = useMemo<WorkspaceProfileSummary>(() => {
    if (profileSummary) return profileSummary;
    const approved = workspaceBatches.filter((b) => b.status === "APPROVED").length;
    const active = Math.max(0, workspaceBatches.length - approved);
    const totalDryKg = ledgerEntries.reduce(
      (acc, entry) => acc + (Number(entry.total_approved_dry_kg) || 0),
      0,
    );
    return {
      total_groups: workspaceBatches.length,
      active_groups: active,
      approved_groups: approved,
      ledger_year: ledgerYear,
      ledger_plot_count: ledgerEntries.length,
      ledger_total_approved_dry_kg: Math.round(totalDryKg * 100) / 100,
    };
  }, [ledgerEntries, ledgerYear, profileSummary, workspaceBatches]);

  const alertsHeaderVariant = useMemo<"block" | "review" | "default">(() => {
    let hasAmberBlocker = false;
    for (const alert of displayedAlerts) {
      if (alert.severity === "RED") return "block";
      const targetPlot = activePlots.find(
        (p) => p.id === alert.plot_id || p.plotRef === alert.plot_ref,
      );
      const isBufferMonitoring =
        !alert.wdpa_overlap &&
        (Boolean(alert.is_buffer_monitoring) ||
          (targetPlot
            ? effectiveVerdict(targetPlot) === "GREEN"
            : alert.post_2020_loss_ha <= 0 &&
              alert.nearest_reserve_km !== null &&
              alert.nearest_reserve_km <= 3.0));
      if (!isBufferMonitoring) hasAmberBlocker = true;
    }
    return hasAmberBlocker ? "review" : "default";
  }, [activePlots, displayedAlerts]);

  const flaggedCount = useMemo(
    () => activePlots.filter((p) => effectiveVerdict(p) !== "GREEN").length,
    [activePlots],
  );

  const summaryData = useMemo(
    () =>
      buildWatchdogSummaryData(
        batch?.batchLabel || "Current group",
        formatCheckedLabel(batch?.completedAt || batch?.createdAt),
        activePlots,
      ),
    [activePlots, batch],
  );

  function closeAddPlotMode() {
    setDraftMode("idle");
    setDraftGeometry(null);
    setDraftVertexCount(0);
    setDraftEstimatedHa(null);
    setAddPlotDraft(EMPTY_ADD_PLOT_DRAFT);
    mapHandleRef.current?.clearDraft();
    setLeftMode("list");
  }

  function selectPlot(plot: WatchPlotRecord) {
    closeAddPlotMode();
    setSelectedPlotId(plot.id);
    setLeftMode("detail");
    setActiveView("map");
    restoreLp();
    if (typeof window !== "undefined" && window.innerWidth <= 760 && lpSheet.idx === 0) {
      lpSheet.set(1);
    }
    window.setTimeout(() => {
      mapHandleRef.current?.flyToPlot(plot.id);
    }, 60);
  }

  function openAddPlotMode(options?: { preserveDraft?: boolean }) {
    if (isLockedRef.current) {
      showToast(
        "Approved groups are locked. Start a new group to add plots.",
        "warning",
      );
      return;
    }
    if (!batchRef.current) {
      setNewGroupThenAdd(true);
      setNewGroupInput("");
      setNewGroupOpen(true);
      return;
    }
    setActiveView("map");
    setLeftMode("add");
    if (!options?.preserveDraft) {
      setAddWay("pin");
      setDraftMode("pin");
      setDraftGeometry(null);
      setDraftVertexCount(0);
      setDraftEstimatedHa(null);
      setAddPlotDraft(EMPTY_ADD_PLOT_DRAFT);
      setAddedRelayCount(0);
    }
    restoreLp();
    if (typeof window !== "undefined" && window.innerWidth <= 760) {
      lpSheet.set(1);
    }
  }

  function openUploadModal(first = false) {
    if (!first && isLocked) {
      showToast(
        "Approved groups are locked. Upload into a new group instead.",
        "warning",
      );
      return;
    }
    setUploadFirstVisit(first);
    setUploadOpen(true);
  }

  async function handleStartNewGroupAudit(payload: BatchAuditRequestPayload) {
    const token = await getCurrentIdToken();
    if (!token) throw new Error("Sign in to upload supplier plots.");
    setIdToken(token);
    setWatchdogAlerts(null);
    setSelectedPlotId(null);
    setLeftMode("list");
    const accepted = await startBatchAudit(token, payload);
    await loadBatchById(token, accepted.batch_id, {
      onFinished: () => {
        setUploadOpen(false);
        setUploadFirstVisit(false);
        showToast(
          `${accepted.total_plots} plots checked and added to ${payload.label}`,
          "check-circle",
        );
      },
    });
    const list = await listWorkspaceBatches(token, 25, 0);
    setWorkspaceBatches(list);
    if (accepted.status !== "PROCESSING") {
      setUploadOpen(false);
      setUploadFirstVisit(false);
    }
  }

  async function handleAppendToCurrentGroup(
    plotsGeojson: BatchAuditRequestPayload["plots_geojson"],
  ) {
    if (!batch) return;
    const token = await getCurrentIdToken();
    if (!token) throw new Error("Sign in to add plots.");
    setIdToken(token);
    const res = await appendPlotsToBatch(token, batch.id, plotsGeojson);
    await loadBatchById(token, batch.id, {
      onFinished: () => {
        setUploadOpen(false);
        setUploadFirstVisit(false);
        showToast(
          `${res.added_plot_ids.length} plots checked and added to ${batch.batchLabel}`,
          "check-circle",
        );
      },
    });
  }

  async function handleSaveRelayPlot(
    plotInput: SinglePlotRelayInput,
    addAnother: boolean,
  ): Promise<boolean> {
    if (!batch) return false;
    setAddSaving(true);
    try {
      const feature = buildSinglePlotFeature(plotInput);
      const fc = { type: "FeatureCollection" as const, features: [feature] };

      if (!batch.isBackendSynced) {
        const localId = `local-${Date.now()}`;
        const localPlot: WatchPlotRecord = {
          id: localId,
          plotRef:
            plotInput.plotRef ||
            `PLT-${String(batch.plots.length + 1).padStart(3, "0")}`,
          farmerName: maskOfflineOwnerPii(plotInput.ownerName),
          nicMasked: "Masked under PDPA",
          district: plotInput.district || "District not set",
          gnDivision: plotInput.gnDivision || "Village not set",
          dsDivision: "",
          areaHa: plotInput.areaHa,
          arpDisplay: plotInput.deedArp
            ? `${plotInput.deedArp} (${plotInput.areaHa.toFixed(2)} ha)`
            : `${plotInput.areaHa.toFixed(2)} ha`,
          permitCode: plotInput.permitCode || null,
          permitType: plotInput.permitCode?.includes("/NP/")
            ? "NP"
            : plotInput.permitCode
              ? "RP"
              : null,
          replantingYear: plotInput.replantingYear ?? null,
          geometry: plotInput.geometry,
          wdpaOverlap: false,
          nearestReserveKm: 8.5,
          nearestReserveName: "Sinharaja Forest Reserve",
          baseline2020Forest: false,
          post2020LossHa: 0,
          lossYear: null,
          verdict: "GREEN",
          verdictRuleId: "CASE_7_PRE_CUTOFF_CLEAN",
          uiLabel: "Forest-free. Ready to keep selling.",
          explanation:
            "Offline sample preview: connect backend API for live satellite and WDPA verification.",
          replantingConfirmed: false,
          removedFromShipment: false,
          allocatedDryKg: plotInput.allocatedMassKg ?? 0,
          traceSteps: [],
        };
        setBatch({ ...batch, plots: [...batch.plots, localPlot] });
        setAddedRelayCount((c) => c + 1);
        showToast(`${localPlot.plotRef} saved`, "check-circle");
        if (!addAnother) {
          closeAddPlotMode();
          setSelectedPlotId(localId);
          setLeftMode("detail");
        }
        return true;
      }

      const token = await getCurrentIdToken();
      if (!token) throw new Error("Sign in to save plots.");
      setIdToken(token);
      const appended = await appendPlotsToBatch(token, batch.id, fc);
      const addedPlotId = appended.added_plot_ids[0];

      stopPolling();
      await new Promise<void>((resolve, reject) => {
        const checkDone = async () => {
          if (!mountedRef.current) {
            resolve();
            return;
          }
          try {
            const activeToken = (await getCurrentIdToken()) ?? token;
            if (!mountedRef.current) {
              resolve();
              return;
            }
            const st = await fetchBatchStatus(activeToken, batch.id);
            if (!mountedRef.current) {
              resolve();
              return;
            }
            if (st.status === "PROCESSING") {
              pollTimerRef.current = setTimeout(() => {
                pollTimerRef.current = null;
                void checkDone();
              }, 500);
              return;
            }
            const view = mapBatchStatusToViewModel(st);
            setBatch(view);
            const list = await listWorkspaceBatches(activeToken, 25, 0);
            if (!mountedRef.current) {
              resolve();
              return;
            }
            setWorkspaceBatches(list);
            await refreshBatchReserves(activeToken, batch.id);
            const addedPlot = view.plots.find((p) => p.id === addedPlotId);
            setAddedRelayCount((c) => c + 1);
            showToast(
              `${addedPlot?.plotRef || "Plot"} saved and checked: ${addedPlot ? statusLabelOf(statusKeyOf(addedPlot)) : "Ready"}`,
              "check-circle",
            );
            if (!addAnother && addedPlot) {
              closeAddPlotMode();
              setSelectedPlotId(addedPlot.id);
              setLeftMode("detail");
              mapHandleRef.current?.flyToPlot(addedPlot.id);
            }
            resolve();
          } catch (err) {
            reject(err);
          }
        };
        void checkDone();
      });
      return true;
    } finally {
      if (mountedRef.current) setAddSaving(false);
    }
  }

  async function handleLoadSample(id: SampleScenarioId) {
    const payload = buildSampleBatchAuditRequest(id);
    try {
      await handleStartNewGroupAudit(payload);
    } catch {
      const localView = localScenarioToView(id);
      setBatch(localView);
      setUploadOpen(false);
      setUploadFirstVisit(false);
      showToast(`${localView.batchLabel} is open (offline preview)`, "info");
    }
  }

  async function handleCreateGroup() {
    const label = newGroupInput.trim();
    if (!label) return;
    setDialogBusy(true);
    try {
      const token = await getCurrentIdToken();
      if (!token) throw new Error("Sign in to create a group.");
      setIdToken(token);
      const created = await createWorkspaceBatch(token, { label });
      const view = mapBatchStatusToViewModel(created);
      setBatch(view);
      setSelectedPlotId(null);
      setLeftMode("list");
      setWatchdogAlerts(null);
      const list = await listWorkspaceBatches(token, 25, 0);
      setWorkspaceBatches(list);
      setNewGroupOpen(false);
      setUploadOpen(false);
      setUploadFirstVisit(false);
      showToast(`${label} created`, "check-circle");
      if (newGroupThenAdd) {
        setNewGroupThenAdd(false);
        setActiveView("map");
        setLeftMode("add");
        setAddWay("pin");
        setDraftMode("pin");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not create group.", "warning");
    } finally {
      setDialogBusy(false);
    }
  }

  async function handleRenameGroup() {
    if (!batch) return;
    const label = renameInput.trim();
    if (!label) return;
    setDialogBusy(true);
    try {
      if (batch.isBackendSynced) {
        const token = await getCurrentIdToken();
        if (!token) throw new Error("Sign in to rename this group.");
        const updated = await renameWorkspaceBatch(token, batch.id, label);
        setBatch(mapBatchStatusToViewModel(updated));
        const list = await listWorkspaceBatches(token, 25, 0);
        setWorkspaceBatches(list);
      } else {
        setBatch({ ...batch, batchLabel: label });
      }
      setRenameOpen(false);
      showToast("Group renamed", "check-circle");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not rename group.", "warning");
    } finally {
      setDialogBusy(false);
    }
  }

  async function handleDeleteGroup() {
    if (!batch) return;
    const deletedName = batch.batchLabel;
    setDialogBusy(true);
    try {
      if (batch.isBackendSynced) {
        const token = await getCurrentIdToken();
        if (!token) throw new Error("Sign in to delete this group.");
        await deleteWorkspaceBatch(token, batch.id);
        const list = await listWorkspaceBatches(token, 25, 0);
        setWorkspaceBatches(list);
        if (list.length > 0) {
          await loadBatchById(token, list[0].batch_id);
        } else {
          setBatch(null);
          setUploadFirstVisit(true);
          setUploadOpen(true);
        }
      } else {
        setBatch(null);
        setUploadFirstVisit(true);
        setUploadOpen(true);
      }
      setSelectedPlotId(null);
      setLeftMode("list");
      setDeleteOpen(false);
      showToast(`${deletedName} deleted`, "info");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not delete group.", "warning");
    } finally {
      setDialogBusy(false);
    }
  }

  async function handleResetWorkspace() {
    setDialogBusy(true);
    try {
      const token = await getCurrentIdToken();
      if (!token) throw new Error("Sign in to reset your workspace.");
      const res = await resetWorkspaceDrafts(token);
      setProfileSummary(null);
      const list = await refreshWorkspaceSummary(token);
      setWatchdogAlerts(null);
      setSelectedPlotId(null);
      setLeftMode("list");
      if (list.length > 0) {
        await loadBatchById(token, list[0].batch_id);
      } else {
        setBatch(null);
        setUploadFirstVisit(true);
        setUploadOpen(true);
      }
      setResetOpen(false);
      showToast(
        `Workspace reset. ${res.preserved_approved_batches} approved group(s) kept.`,
        "check-circle",
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Workspace reset failed.", "warning");
    } finally {
      setDialogBusy(false);
    }
  }

  async function handleConfirmReplanting(plotId: string) {
    if (!batch || isLocked) return;
    if (!batch.isBackendSynced) {
      setBatch({
        ...batch,
        plots: batch.plots.map((p) =>
          p.id === plotId ? { ...p, replantingConfirmed: true } : p,
        ),
      });
      showToast("Replanting confirmed. The farmer can keep selling.", "check-circle");
      return;
    }
    const token = await getCurrentIdToken();
    if (!token) return;
    const updated = await resolveBatchPlot(token, batch.id, plotId, "CONFIRMED_REPLANTING");
    setBatch((prev) =>
      prev
        ? {
            ...prev,
            kpis: updated.kpis,
            integrityIssues: updated.integrity_issues,
            volumeCheck: updated.volume_check,
            plots: prev.plots.map((p) =>
              p.id === plotId ? { ...p, replantingConfirmed: true } : p,
            ),
          }
        : prev,
    );
    showToast("Replanting confirmed. The farmer can keep selling.", "check-circle");
  }

  async function handleRemovePlot(plotId: string) {
    if (!batch || isLocked) return;
    const targetPlot = batch.plots.find((p) => p.id === plotId);
    if (!batch.isBackendSynced) {
      setBatch({
        ...batch,
        plots: batch.plots.map((p) =>
          p.id === plotId ? { ...p, removedFromShipment: true } : p,
        ),
      });
    } else {
      const token = await getCurrentIdToken();
      if (!token) return;
      const updated = await resolveBatchPlot(token, batch.id, plotId, "REMOVED");
      setBatch((prev) =>
        prev
          ? {
              ...prev,
              kpis: updated.kpis,
              integrityIssues: updated.integrity_issues,
              volumeCheck: updated.volume_check,
              plots: prev.plots.map((p) =>
                p.id === plotId ? { ...p, removedFromShipment: true } : p,
              ),
            }
          : prev,
      );
      await refreshBatchReserves(token, batch.id);
    }
    setSelectedPlotId(null);
    setLeftMode("list");
    showToast(`${targetPlot?.plotRef || "Plot"} removed from this group`, "info");
  }

  async function handleInspectPhoto(
    plotId: string,
    file: File,
  ): Promise<PhotoInspectionResponse | null> {
    if (!batch || !batch.isBackendSynced) return null;
    const token = await getCurrentIdToken();
    if (!token) throw new Error("Sign in to inspect field photos.");
    const res = await inspectPlotFieldPhoto(token, batch.id, plotId, file, "en");
    setBatch((prev) =>
      prev
        ? {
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
          }
        : prev,
    );
    return res;
  }

  async function handleWatchdogScan() {
    if (!batch) return;
    setWatchdogScanning(true);
    try {
      if (batch.isBackendSynced) {
        const token = await getCurrentIdToken();
        if (token) {
          const res = await runWatchdogSweep(token, batch.id);
          setWatchdogAlerts(res.alerts);
          showToast(
            res.total_alerts > 0
              ? `Scan finished. ${res.total_alerts} alert(s) found.`
              : "Scan finished. No new clearing found.",
            "check-circle",
          );
          return;
        }
      }
      showToast("Scan finished. No new clearing found.", "check-circle");
    } catch (err) {
      if (err instanceof ApiError && err.status === 429) {
        setQuotaNotice(true);
      }
      showToast(err instanceof Error ? err.message : "Scan failed.", "warning");
    } finally {
      setWatchdogScanning(false);
    }
  }

  async function handleSaveCustoms(next: {
    hsCode?: string;
    naturalRubberPct?: number;
    netMassKg?: number;
    harvestDays?: number;
    narUnits?: number | null;
  }) {
    if (!batch || isLocked) return;
    const merged: WatchBatchView = {
      ...batch,
      hsCode: next.hsCode ?? batch.hsCode,
      naturalRubberPct: next.naturalRubberPct ?? batch.naturalRubberPct,
      netMassKg: next.netMassKg ?? batch.netMassKg,
      harvestDays: next.harvestDays ?? batch.harvestDays,
      narUnits: next.narUnits !== undefined ? next.narUnits : batch.narUnits,
    };
    setBatch(merged);
    if (!merged.isBackendSynced) return;
    setCustomsSaving(true);
    try {
      const token = await getCurrentIdToken();
      if (!token) return;
      const updated = await updateBatchCustoms(token, merged.id, {
        hs_code: merged.hsCode,
        net_mass_kg: Math.max(1, merged.netMassKg),
        commodity_content_ratio: Math.min(1, Math.max(0.01, merged.naturalRubberPct / 100)),
        harvest_days: merged.harvestDays,
        supplementary_unit_value: merged.narUnits,
      });
      setBatch(mapBatchStatusToViewModel(updated));
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not save volume settings.", "warning");
    } finally {
      setCustomsSaving(false);
    }
  }

  async function handleSignOff(payload: {
    officerName: string;
    hsCode?: string;
    naturalRubberPct?: number;
    narUnits?: number | null;
  }) {
    if (!batch || isLocked) return;
    setSigning(true);
    setSignOffError(null);
    try {
      if (!batch.isBackendSynced) {
        const currentYear = new Date().getUTCFullYear();
        const activeLocalPlots = batch.plots.filter((p) => !p.removedFromShipment);
        const totalLocalArea = activeLocalPlots.reduce(
          (sum, p) => sum + Math.max(0, p.areaHa),
          0,
        );
        const nextPct = payload.naturalRubberPct ?? batch.naturalRubberPct;
        const totalDryKg = Math.max(0, batch.netMassKg) * (nextPct / 100);
        setBatch({
          ...batch,
          status: "APPROVED",
          signedByName: payload.officerName,
          signedAt: new Date().toISOString(),
        });
        setLedgerYear(currentYear);
        setLedgerEntries((prev) => {
          const byKey = new Map(prev.map((e) => [e.plot_key, { ...e }]));
          for (const plot of activeLocalPlots) {
            const key = (plot.permitCode || plot.plotRef || plot.id).replace(/\//g, "_");
            const addedDry =
              plot.allocatedDryKg > 0
                ? plot.allocatedDryKg * (nextPct / 100)
                : totalLocalArea > 0
                  ? totalDryKg * (plot.areaHa / totalLocalArea)
                  : 0;
            const existing = byKey.get(key);
            const nextDry = (existing?.total_approved_dry_kg || 0) + addedDry;
            const areaHa = Math.max(0, existing?.area_ha || plot.areaHa);
            const rate = areaHa > 0 ? Math.round((nextDry / areaHa) * 100) / 100 : 0;
            byKey.set(key, {
              year: currentYear,
              plot_key: key,
              total_approved_dry_kg: Math.round(nextDry * 100) / 100,
              area_ha: areaHa,
              batch_ids: Array.from(new Set([...(existing?.batch_ids || []), batch.id])),
              updated_at: new Date().toISOString(),
              cumulative_yield_kg_ha_yr: rate,
              zone: rate > 2500 ? "RED" : rate > 1500 ? "AMBER" : "GREEN",
              status_label:
                rate > 2500
                  ? "Exceeds 2,500 kg/ha/yr ceiling"
                  : rate > 1500
                    ? `Amber review zone (${Math.round(rate).toLocaleString("en-US")} kg/ha/yr)`
                    : "Within normal cap (1,500 kg/ha/yr)",
            });
          }
          return Array.from(byKey.values());
        });
        showToast("Signed off. This group is now approved and locked.", "check-circle");
        return;
      }
      const token = await getCurrentIdToken();
      if (!token) throw new Error("Sign in to sign off.");
      await signOffBatch(token, batch.id, {
        officer_name: payload.officerName,
        attest_physical_id: true,
        attest_original_permit: true,
        attest_eudr_compliance: true,
        hs_code: payload.hsCode,
        commodity_content_ratio: payload.naturalRubberPct
          ? Math.min(1, Math.max(0.01, payload.naturalRubberPct / 100))
          : undefined,
        supplementary_unit_value: payload.narUnits,
      });
      setProfileSummary(null);
      await Promise.all([
        loadBatchById(token, batch.id),
        refreshWorkspaceSummary(token),
      ]);
      showToast("Signed off. This group is now approved and locked.", "check-circle");
    } catch (err) {
      setSignOffError(err instanceof Error ? err.message : "Sign-off failed.");
    } finally {
      setSigning(false);
    }
  }

  async function handleDuplicateAsNewDraft() {
    if (!batch || duplicating) return;
    setDuplicating(true);
    try {
      const cleanBase = batch.batchLabel.replace(/\s*\(Draft copy\)$/i, "").trim();
      const nextLabel = `${cleanBase || "Supplier Group"} (Draft copy)`;

      if (!batch.isBackendSynced) {
        const copiedPlots = batch.plots
          .filter((p) => !p.removedFromShipment)
          .map((p) => ({
            ...p,
            replantingConfirmed: false,
            removedFromShipment: false,
          }));
        const draftId = `draft-${Date.now()}`;
        const draftView: WatchBatchView = {
          ...batch,
          id: draftId,
          batchLabel: nextLabel,
          status: "READY",
          isSample: false,
          signedByName: null,
          signedAt: null,
          dossierSha256: null,
          plots: copiedPlots,
        };
        setBatch(draftView);
        setSelectedPlotId(null);
        setLeftMode("list");
        setActiveView("map");
        showToast(
          interpolate(wm.duplicatedDraftToast, { label: draftView.batchLabel }),
          "check-circle",
        );
        return;
      }

      const token = await getCurrentIdToken();
      if (!token) throw new Error("Sign in to duplicate this group.");
      setIdToken(token);
      const duplicated = await duplicateWorkspaceBatch(token, batch.id, nextLabel);
      const view = mapBatchStatusToViewModel(duplicated);
      setBatch(view);
      setSelectedPlotId(null);
      setHighlightedPlotIds(null);
      setWatchdogAlerts(null);
      setLeftMode("list");
      setActiveView("map");
      await Promise.all([
        refreshWorkspaceSummary(token),
        refreshBatchReserves(token, duplicated.batch_id),
      ]);
      showToast(
        interpolate(wm.duplicatedDraftToast, { label: view.batchLabel }),
        "check-circle",
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Could not duplicate group.",
        "warning",
      );
    } finally {
      setDuplicating(false);
    }
  }

  async function handleDownloadTraces() {
    if (!batch) return;
    setExportBusy(true);
    try {
      if (batch.isBackendSynced) {
        const token = await getCurrentIdToken();
        if (!token) throw new Error("Sign in to download EU TRACES file.");
        const traces = await exportBatchTraces(token, batch.id);
        downloadBlobFile(
          JSON.stringify(traces, null, 2),
          `${batch.batchLabel.replace(/\W+/g, "-")}-TRACES.geojson`,
          "application/geo+json",
        );
      } else {
        downloadBlobFile(
          JSON.stringify(
            {
              type: "FeatureCollection",
              features: activePlots.map((p) => ({
                type: "Feature",
                properties: {
                  ProducerCountry: "LK",
                  ProductionPlace: p.plotRef,
                  Area: p.areaHa,
                },
                geometry: p.geometry,
              })),
            },
            null,
            2,
          ),
          `${batch.batchLabel.replace(/\W+/g, "-")}-TRACES.geojson`,
          "application/geo+json",
        );
      }
      showToast("EU TRACES file downloaded", "check-circle");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Download failed.", "warning");
    } finally {
      setExportBusy(false);
    }
  }

  async function handleDownloadDossier() {
    if (!batch) return;
    setExportBusy(true);
    try {
      if (batch.isBackendSynced) {
        const token = await getCurrentIdToken();
        if (!token) throw new Error("Sign in to download audit dossier.");
        const dossier = await exportBatchDossier(token, batch.id);
        downloadBlobFile(
          JSON.stringify(dossier, null, 2),
          `${batch.batchLabel.replace(/\W+/g, "-")}-dossier.json`,
          "application/json",
        );
      } else {
        downloadBlobFile(
          JSON.stringify(batch, null, 2),
          `${batch.batchLabel.replace(/\W+/g, "-")}-dossier.json`,
          "application/json",
        );
      }
      showToast("Audit dossier downloaded", "check-circle");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Download failed.", "warning");
    } finally {
      setExportBusy(false);
    }
  }

  function handlePrintAuditReport() {
    if (!batch) return;
    const html = buildPrintableSignedBatchAuditReportHtml(
      {
        batchLabel: batch.batchLabel,
        organisationName: workspaceProfile?.org_name || BRAND.appName,
        status: batch.status,
        signedAt: batch.signedAt,
        signedByName: batch.signedByName,
        dossierSha256: batch.dossierSha256,
        hsCode: batch.hsCode,
        naturalRubberPct: batch.naturalRubberPct,
        netMassKg: batch.netMassKg,
        effectiveYieldKgHaYr: batch.volumeCheck?.effective_yield_kg_ha_yr ?? null,
        plots: activePlots,
      },
      lang,
    );
    printHtmlDocument(html, `${batch.batchLabel.replace(/\W+/g, "-")}-audit-report.html`);
    showToast("Audit report ready to print or save as PDF", "check-circle");
  }

  function handleAssistantUiActions(actions: AtlasUiAction[]) {
    let pinAppliedInBatch = false;
    for (const action of actions) {
      if (action.type === "FILTER_VIEW") {
        const f = String(action.payload.plot_filter || "");
        setActiveView("map");
        setLeftMode("list");
        restoreLp();
        if (f === "GREEN") setPlotFilter("pass");
        else if (f === "AMBER") setPlotFilter("review");
        else if (f === "RED") setPlotFilter("block");
        else if (f === "BUFFER_3KM") setPlotFilter("near");
        else setPlotFilter("all");

        const rawIds = action.payload.plot_ids;
        if (Array.isArray(rawIds) && rawIds.length > 0) {
          setHighlightedPlotIds(rawIds.map(String));
        } else {
          setHighlightedPlotIds(null);
        }
        if (typeof action.payload.search_query === "string") {
          setSearchQuery(action.payload.search_query);
        } else {
          setSearchQuery("");
        }
      } else if (action.type === "OPEN_PLOT") {
        const targetId =
          typeof action.payload.plot_id === "string"
            ? action.payload.plot_id
            : null;
        const targetRef =
          typeof action.payload.plot_ref === "string"
            ? action.payload.plot_ref.toLowerCase()
            : null;
        const match = activePlots.find(
          (p) =>
            (targetId && p.id === targetId) ||
            (targetRef && p.plotRef.toLowerCase() === targetRef),
        );
        if (match) {
          setHighlightedPlotIds(null);
          selectPlot(match);
        }
      } else if (action.type === "SWITCH_VIEW") {
        const nextView = String(action.payload.view || "").toLowerCase();
        if (
          nextView === "map" ||
          nextView === "volume" ||
          nextView === "export"
        ) {
          if (nextView !== "map") closeAddPlotMode();
          setActiveView(nextView);
        }
      } else if (action.type === "RUN_WATCHDOG") {
        setActiveView("map");
        setAlertsCardMin(false);
        void handleWatchdogScan();
      } else if (action.type === "PREFILL_VOLUME") {
        const nextCustoms: {
          hsCode?: string;
          naturalRubberPct?: number;
          netMassKg?: number;
          harvestDays?: number;
          narUnits?: number | null;
        } = {};
        if (
          typeof action.payload.hs_code === "string" &&
          action.payload.hs_code.trim()
        ) {
          nextCustoms.hsCode = action.payload.hs_code.trim();
        }
        if (
          action.payload.natural_rubber_pct !== undefined &&
          action.payload.natural_rubber_pct !== null &&
          Number.isFinite(Number(action.payload.natural_rubber_pct))
        ) {
          nextCustoms.naturalRubberPct = Number(
            action.payload.natural_rubber_pct,
          );
        }
        if (
          action.payload.net_mass_kg !== undefined &&
          action.payload.net_mass_kg !== null &&
          Number.isFinite(Number(action.payload.net_mass_kg))
        ) {
          nextCustoms.netMassKg = Number(action.payload.net_mass_kg);
        }
        if (
          action.payload.harvest_days !== undefined &&
          action.payload.harvest_days !== null &&
          Number.isFinite(Number(action.payload.harvest_days))
        ) {
          nextCustoms.harvestDays = Number(action.payload.harvest_days);
        }
        if (
          action.payload.nar_units !== undefined &&
          action.payload.nar_units !== null &&
          Number.isFinite(Number(action.payload.nar_units))
        ) {
          nextCustoms.narUnits = Number(action.payload.nar_units);
        }
        if (action.payload.switch_to_volume !== false) {
          closeAddPlotMode();
          setActiveView("volume");
        }
        if (Object.keys(nextCustoms).length > 0) {
          void handleSaveCustoms(nextCustoms);
        }
      } else if (action.type === "OPEN_ADD_PLOT") {
        openAddPlotMode();
      } else if (action.type === "FILL_ADD_PLOT_FORM") {
        setAddPlotDraft((prev) => applyFillAddPlotAction(prev, action.payload));
        if (action.payload.open_drawer !== false) {
          openAddPlotMode({ preserveDraft: true });
        }
        const propPin = action.payload.proposed_pin;
        if (propPin && typeof propPin === "object" && !pinAppliedInBatch) {
          const pLat = Number((propPin as Record<string, unknown>).lat);
          const pLon = Number((propPin as Record<string, unknown>).lon);
          if (Number.isFinite(pLat) && Number.isFinite(pLon) && !isLocked && batch) {
            pinAppliedInBatch = true;
            setDraftGeometry(buildPointGeometry(pLon, pLat));
            setDraftMode("pin");
            mapHandleRef.current?.flyToLatLon(pLat, pLon, 15);
            showToast("Pin loaded from attachment. Please confirm location before saving.", "info");
          }
        }
      } else if (action.type === "CENTER_MAP") {
        if (!pinAppliedInBatch) {
          const cLat = Number(action.payload.center_lat);
          const cLon = Number(action.payload.center_lon);
          const cZoom = Number(action.payload.zoom) || 14;
          const gnName = typeof action.payload.gn_division === "string" ? action.payload.gn_division : "";
          const distName = typeof action.payload.district === "string" ? action.payload.district : "";
          if (Number.isFinite(cLat) && Number.isFinite(cLon)) {
            setActiveView("map");
            mapHandleRef.current?.flyToLatLon(cLat, cLon, cZoom);
            if (gnName) {
              showToast(
                distName ? `Centered map on ${gnName}, ${distName}` : `Centered map on ${gnName}`,
                "info",
              );
            }
          }
        }
      } else if (action.type === "PROPOSE_PIN") {
        if (!pinAppliedInBatch) {
          const pLat = Number(action.payload.lat);
          const pLon = Number(action.payload.lon);
          if (Number.isFinite(pLat) && Number.isFinite(pLon) && !isLocked && batch) {
            pinAppliedInBatch = true;
            openAddPlotMode({ preserveDraft: true });
            setDraftGeometry(buildPointGeometry(pLon, pLat));
            setDraftMode("pin");
            mapHandleRef.current?.flyToLatLon(pLat, pLon, 15);
            showToast(
              String(action.payload.label || "From your photo, please confirm location before saving."),
              "info",
            );
          }
        }
      } else if (action.type === "OPEN_UPLOAD") {
        openUploadModal(false);
      } else if (action.type === "OPEN_FOREST_SUMMARY") {
        setSummaryOpen(true);
      } else if (action.type === "SWITCH_GROUP" && typeof action.payload.batch_id === "string") {
        const targetBatchId = action.payload.batch_id;
        void (async () => {
          const token = await getCurrentIdToken();
          if (!token) return;
          setWatchdogAlerts(null);
          setSelectedPlotId(null);
          setHighlightedPlotIds(null);
          setLeftMode("list");
          setActiveView("map");
          if (action.payload.refresh_list) {
            const list = await listWorkspaceBatches(token, 25, 0);
            if (mountedRef.current) setWorkspaceBatches(list);
          }
          await loadBatchById(token, targetBatchId);
        })();
      } else if (action.type === "REFRESH_GROUP") {
        const targetBatchId =
          typeof action.payload.batch_id === "string"
            ? action.payload.batch_id
            : batch?.id;
        void (async () => {
          const token = await getCurrentIdToken();
          if (!token || !targetBatchId) return;
          const list = await listWorkspaceBatches(token, 25, 0);
          if (mountedRef.current) setWorkspaceBatches(list);
          await loadBatchById(token, targetBatchId);
        })();
      } else if (action.type === "GROUP_DELETED") {
        const deletedId = String(action.payload.batch_id || "");
        void (async () => {
          const token = await getCurrentIdToken();
          if (!token) return;
          const list = await listWorkspaceBatches(token, 25, 0);
          if (!mountedRef.current) return;
          setWorkspaceBatches(list);
          const next = list.find((b) => b.batch_id !== deletedId) ?? list[0];
          setSelectedPlotId(null);
          setHighlightedPlotIds(null);
          setLeftMode("list");
          if (next) {
            await loadBatchById(token, next.batch_id);
          } else {
            setBatch(null);
            setUploadFirstVisit(true);
            setUploadOpen(true);
          }
        })();
      } else if (action.type === "WORKSPACE_RESET") {
        void (async () => {
          const token = await getCurrentIdToken();
          if (!token) return;
          setProfileSummary(null);
          const list = await refreshWorkspaceSummary(token);
          if (!mountedRef.current) return;
          setSelectedPlotId(null);
          setHighlightedPlotIds(null);
          setLeftMode("list");
          if (list.length > 0) {
            await loadBatchById(token, list[0].batch_id);
          } else {
            setBatch(null);
            setUploadFirstVisit(true);
            setUploadOpen(true);
          }
        })();
      } else if (action.type === "OPEN_DRAFT_PLOTS_REVIEW") {
        const plots = Array.isArray(action.payload.plots)
          ? (action.payload.plots as AtlasDraftPlotsReview["plots"])
          : [];
        setDraftPlotsReview({
          saved: false,
          source_note: String(action.payload.source_note || "Extracted supplier list"),
          plot_count: plots.length,
          plots,
        });
        setUploadFirstVisit(false);
        setUploadOpen(true);
      } else if (action.type === "LOAD_SAMPLE") {
        const rawScenario = String(action.payload.scenario || "rainforest");
        const scenario: SampleScenarioId =
          rawScenario === "clean" || rawScenario === "replanted"
            ? rawScenario
            : "rainforest";
        void handleLoadSample(scenario);
      } else if (action.type === "PRINT_AUDIT_REPORT") {
        handlePrintAuditReport();
      }
    }
  }

  function stepPlot(delta: number) {
    if (activePlots.length === 0) return;
    const currentIdx = selectedPlot
      ? activePlots.findIndex((p) => p.id === selectedPlot.id)
      : -1;
    const nextIdx =
      currentIdx === -1
        ? 0
        : (currentIdx + delta + activePlots.length) % activePlots.length;
    selectPlot(activePlots[nextIdx]);
  }

  if (authLoading) {
    return (
      <div className="mx-auto flex min-h-[70vh] max-w-4xl items-center justify-center px-6">
        <div className="panel grid w-full max-w-md gap-3 p-6">
          <div className="sk h-6 w-40" />
          <div className="sk h-4 w-full" />
          <div className="sk h-11 w-full" />
        </div>
      </div>
    );
  }

  if (!authUser) {
    return (
      <WatchAuthGate
        onBeforeRegister={(profile) => {
          pendingBootstrapRef.current = profile;
        }}
      />
    );
  }

  const orgName = workspaceProfile?.org_name || authUser.displayName || "Workspace";
  const railMainItems: AppRailItem[] = [
    {
      id: "v-map",
      label: "Forest map",
      icon: <MapTrifold size={22} weight="light" aria-hidden="true" />,
      current: activeView === "map",
      onClick: () => setActiveView("map"),
    },
    {
      id: "v-volume",
      label: "Volume checks",
      icon: <Scales size={22} weight="light" aria-hidden="true" />,
      current: activeView === "volume",
      onClick: () => {
        closeAddPlotMode();
        setActiveView("volume");
      },
    },
    {
      id: "v-export",
      label: "Export for EU (TRACES)",
      icon: <Export size={22} weight="light" aria-hidden="true" />,
      current: activeView === "export",
      onClick: () => {
        closeAddPlotMode();
        setActiveView("export");
      },
    },
    {
      id: "alerts",
      label: "Forest alerts",
      icon: <Siren size={22} weight="light" aria-hidden="true" />,
      badge: displayedAlerts.length > 0 ? displayedAlerts.length : undefined,
      onClick: () => {
        setActiveView("map");
        setAlertsCardMin(false);
        showToast(
          displayedAlerts.length > 0
            ? `${displayedAlerts.length} forest alert(s) shown on the right`
            : "No alerts in this group",
          "info",
        );
      },
    },
  ];

  const railLowerItems: AppRailItem[] = [
    {
      id: "plot-check",
      label: "Plot Check",
      icon: <MapPinArea size={22} weight="light" aria-hidden="true" />,
      href: "/check",
    },
    {
      id: "how-it-works",
      label: "How it works",
      icon: <BookOpenText size={22} weight="light" aria-hidden="true" />,
      href: "/how-it-works",
    },
  ];

  const firstFlagged = activePlots.find((p) => effectiveVerdict(p) !== "GREEN");
  const suggestions: AssistantSuggestion[] = [
    {
      label: "Show plots within 3 km of Sinharaja",
      query: "Show plots within 3 km of Sinharaja",
      icon: <TreeEvergreen size={20} weight="light" />,
    },
    {
      label: "Scan for forest clearing",
      query: "Scan for forest clearing",
      icon: <Scan size={20} weight="light" />,
    },
    {
      label: firstFlagged
        ? `Why is ${firstFlagged.plotRef} not ready?`
        : "What does EUDR require for rubber?",
      query: firstFlagged
        ? `Why is ${firstFlagged.plotRef} not ready?`
        : "What does EUDR require for rubber?",
      icon: <WarningCircle size={20} weight="light" />,
    },
  ];

  const currentMoreAnchor =
    moreMenuSource === "map" && !isPhoneViewport && activeView === "map"
      ? moreBtnMapRef
      : moreBtnWorkRef;

  const groupSwitcherList = workspaceBatches.length > 0
    ? workspaceBatches
    : batch
      ? [
          {
            batch_id: batch.id,
            label: batch.batchLabel,
            status: batch.status,
            is_sample: batch.isSample,
          },
        ]
      : [];

  const lpState: "collapsed" | "open" | "wide" =
    lpSize === "min" ? "collapsed" : lpSize === "wide" ? "wide" : "open";
  const currentPlotIndex = selectedPlot
    ? activePlots.findIndex((p) => p.id === selectedPlot.id) + 1
    : activePlots.length > 0
      ? 1
      : 0;
  const plotCounterAriaLabel =
    activePlots.length > 0
      ? `Plot ${currentPlotIndex} of ${activePlots.length}`
      : "No plots in group";
  const askAssistantLabel = `Ask ${BRAND.assistantName}`;
  const assistantTriggerLabel = assistantOpen
    ? `Close ${BRAND.assistantName}`
    : askAssistantLabel;

  return (
    <div
      ref={watchPageRef}
      className="watch-page"
      data-lp-state={lpState}
      data-left-mode={leftMode}
      data-atlas-open={assistantOpen ? "true" : "false"}
    >
      <WatchForestMap
        plots={batch?.plots || []}
        reserves={reservesGeoJson}
        showReserves={showReserves}
        selectedPlotId={selectedPlotId}
        draftMode={leftMode === "add" ? draftMode : "idle"}
        draftGeometry={draftGeometry}
        onSelectPlot={selectPlot}
        onDraftGeometryChange={(geom, estHa, vertCount) => {
          setDraftGeometry(geom);
          setDraftEstimatedHa(estHa);
          setDraftVertexCount(vertCount);
          setAddPlotDraft((prev) =>
            prev.locationMismatchWarning ? { ...prev, locationMismatchWarning: null } : prev,
          );
        }}
        onMapReady={(handle) => {
          mapHandleRef.current = handle;
        }}
      />

      <AppRail
        mainItems={railMainItems}
        lowerItems={railLowerItems}
        assistantState={assistantOrbState}
        onOpenAssistant={() => setAssistantOpen((prev) => !prev)}
        user={{
          initials: getInitials(orgName),
          name: orgName,
          org: workspaceProfile?.org_type || "exporter",
          email: authUser.email || "",
        }}
        onOpenProfile={() => setProfileOpen(true)}
        onSignOut={() => void signOutUser()}
        hideMobileTools
      />

      {/* Shared top-left group bar / 56px dark glass phone top bar */}
      <header className="batch-head" aria-label="Active group">
        <div className="chips">
          <span className="chip">
            {activePlots.length} {activePlots.length === 1 ? "plot" : "plots"}
          </span>
          <span
            className={`chip ${
              batch?.status === "APPROVED"
                ? "appr"
                : batch?.status === "PROCESSING"
                  ? "proc"
                  : ""
            }`}
          >
            {batch?.status === "APPROVED" ? (
              <>
                <LockSimple
                  size={14}
                  weight="fill"
                  className="text-[var(--lime)]"
                  aria-hidden="true"
                />
                <span>Approved | locked</span>
              </>
            ) : batch?.status === "PROCESSING" ? (
              <>
                <span className="spin" />
                <span>Processing</span>
              </>
            ) : (
              <>
                <span
                  className="dot"
                  style={{ background: "var(--lime)" }}
                />
                <span>Ready</span>
              </>
            )}
          </span>
        </div>

        <div className="brow">
          <Link
            href="/"
            className="monly shrink-0"
            id="mLogo"
            aria-label={`${BRAND.appName} home`}
          >
            <LogoMark />
          </Link>
          <button
            ref={groupBtnRef}
            type="button"
            className="bname"
            id="bname"
            aria-haspopup="menu"
            aria-expanded={groupMenuOpen}
            title={batch?.batchLabel || "Switch group"}
            onClick={() => setGroupMenuOpen((prev) => !prev)}
          >
            <span id="btitle">{batch?.batchLabel || "No group selected"}</span>
            <CaretDown size={16} weight="regular" className="bname-caret" aria-hidden="true" />
          </button>

          {batch && !isLocked ? (
            <button
              type="button"
              id="renameGroupInline"
              className="icon-btn sm gl rename-btn"
              aria-label={wm.renameGroupTitle}
              title={wm.renameGroupTitle}
              onClick={() => {
                setRenameInput(batch.batchLabel);
                setRenameOpen(true);
              }}
            >
              <PencilSimple size={15} weight="light" aria-hidden="true" />
            </button>
          ) : null}

          <button
            ref={moreBtnWorkRef}
            type="button"
            id="gMore2"
            className="icon-btn sm gl wonly"
            aria-label="More group actions"
            title="More group actions"
            onClick={() => {
              setMoreMenuSource("work");
              setMoreMenuOpen((prev) => !prev);
            }}
          >
            <DotsThree size={18} weight="regular" aria-hidden="true" />
          </button>

          <button
            type="button"
            className="btn btn-lime btn-sm monly"
            id="mAdd"
            aria-label={wm.addPlotBtn}
            disabled={isLocked}
            onClick={() => openAddPlotMode()}
          >
            <Plus size={15} weight="regular" aria-hidden="true" />
            <span>{wm.addShortBtn}</span>
          </button>

          <button
            ref={mobileMenuBtnRef}
            type="button"
            className="icon-btn sm gl monly"
            id="mMenuH"
            aria-label={messages.rail.openMenu}
            aria-expanded={mobileMenuOpen}
            onClick={() => {
              setMobileLangMenuOpen(false);
              setMobileMenuOpen((prev) => !prev);
            }}
          >
            <List size={18} weight="regular" aria-hidden="true" />
          </button>
        </div>

        <div className="gacts">
          <button
            type="button"
            className="btn btn-lime btn-sm"
            disabled={isLocked}
            title={
              isLocked
                ? "Approved groups are locked. Start a new group to add plots."
                : undefined
            }
            onClick={() => openAddPlotMode()}
          >
            <Plus size={16} weight="regular" aria-hidden="true" />
            <span>Add plot</span>
          </button>
          <button
            type="button"
            className="btn btn-sm gl"
            disabled={isLocked}
            title={
              isLocked
                ? "Approved groups are locked. Start a new group to add plots."
                : undefined
            }
            onClick={() => openUploadModal(false)}
          >
            <UploadSimple size={16} weight="light" aria-hidden="true" />
            <span>Upload plots</span>
          </button>
          <button
            ref={moreBtnMapRef}
            type="button"
            className="icon-btn sm gl"
            aria-label="More group actions"
            title="More group actions"
            onClick={() => {
              setMoreMenuSource("map");
              setMoreMenuOpen((prev) => !prev);
            }}
          >
            <DotsThree size={18} weight="regular" aria-hidden="true" />
          </button>
        </div>
      </header>

      <PopoverMenu
        open={groupMenuOpen}
        anchorRef={groupBtnRef}
        onClose={() => setGroupMenuOpen(false)}
        side="bottom-left"
        ariaLabel="Your groups"
        className="min-w-[300px]"
      >
        <div className="mh">Your groups</div>
        {groupSwitcherList.map((item) => {
          const active = item.batch_id === batch?.id;
          return (
            <button
              key={item.batch_id}
              type="button"
              role="menuitem"
              onClick={() => {
                setGroupMenuOpen(false);
                if (!item.batch_id || item.batch_id === batch?.id) return;
                void (async () => {
                  const token = await getCurrentIdToken();
                  if (!token) return;
                  setWatchdogAlerts(null);
                  setSelectedPlotId(null);
                  setLeftMode("list");
                  await loadBatchById(token, item.batch_id);
                })();
              }}
            >
              <Check
                size={16}
                weight="light"
                style={{ visibility: active ? "visible" : "hidden" }}
                aria-hidden="true"
              />
              <span className="flex-1 truncate text-left">{item.label}</span>
              {item.status === "APPROVED" ? (
                <LockSimple
                  size={15}
                  weight="light"
                  className="text-[var(--muted)]"
                  aria-hidden="true"
                />
              ) : null}
              {item.is_sample ? <span className="small">sample</span> : null}
            </button>
          );
        })}
        <div className="divider my-1.5" />
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            setGroupMenuOpen(false);
            setNewGroupThenAdd(false);
            setNewGroupInput("");
            setNewGroupOpen(true);
          }}
        >
          <Plus size={16} weight="light" aria-hidden="true" />
          <span>New group</span>
        </button>
      </PopoverMenu>

      <PopoverMenu
        open={mobileMenuOpen}
        anchorRef={mobileMenuBtnRef}
        onClose={() => setMobileMenuOpen(false)}
        side="bottom-right"
        ariaLabel={messages.rail.mobileNav}
      >
        <div className="mh">{orgName}</div>
        <Link href="/" role="menuitem" onClick={() => setMobileMenuOpen(false)}>
          <House size={17} weight="light" aria-hidden="true" />
          <span>{messages.common.home}</span>
        </Link>
        <Link href="/check" role="menuitem" onClick={() => setMobileMenuOpen(false)}>
          <MapPinArea size={17} weight="light" aria-hidden="true" />
          <span>{messages.nav.plotCheck}</span>
        </Link>
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            setMobileMenuOpen(false);
            setActiveView("map");
            setLeftMode("list");
            lpSheet.set(1);
            showToast(
              displayedAlerts.length > 0
                ? `${displayedAlerts.length} forest alert(s) shown in the plot list`
                : "No alerts in this group",
              "info",
            );
          }}
        >
          <Siren size={17} weight="light" aria-hidden="true" />
          <span>{wm.alertsTitle}</span>
        </button>
        <Link href="/how-it-works" role="menuitem" onClick={() => setMobileMenuOpen(false)}>
          <BookOpenText size={17} weight="light" aria-hidden="true" />
          <span>{messages.nav.howItWorks}</span>
        </Link>
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            setMobileMenuOpen(false);
            setMobileLangMenuOpen(true);
          }}
        >
          <Translate size={17} weight="light" aria-hidden="true" />
          <span>{messages.common.language}</span>
        </button>
        <div className="divider my-1.5" />
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            setMobileMenuOpen(false);
            setProfileOpen(true);
          }}
        >
          <UserCircle size={17} weight="light" aria-hidden="true" />
          <span>{messages.rail.profileOrg}</span>
        </button>
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            setMobileMenuOpen(false);
            void signOutUser();
          }}
        >
          <SignOut size={17} weight="light" aria-hidden="true" />
          <span>{messages.rail.signOut}</span>
        </button>
      </PopoverMenu>

      <PopoverMenu
        open={mobileLangMenuOpen}
        anchorRef={mobileMenuBtnRef}
        onClose={() => setMobileLangMenuOpen(false)}
        side="bottom-right"
        ariaLabel={messages.site.header.selectLanguage}
      >
        <div className="mh">{messages.common.language}</div>
        {languages.map((option) => {
          const active = option.code === lang;
          return (
            <button
              key={option.code}
              type="button"
              role="menuitemradio"
              aria-checked={active}
              className={active ? "on-lang" : undefined}
              onClick={() => {
                setLang(option.code);
                setMobileLangMenuOpen(false);
                showToast(
                  interpolate(messages.common.languageChanged, {
                    label: option.label,
                  }),
                  "translate",
                );
              }}
            >
              {active ? (
                <Check size={17} weight="light" aria-hidden="true" />
              ) : (
                <Translate size={17} weight="light" aria-hidden="true" />
              )}
              <span>{option.label}</span>
            </button>
          );
        })}
      </PopoverMenu>

      <PopoverMenu
        open={moreMenuOpen}
        anchorRef={currentMoreAnchor}
        onClose={() => setMoreMenuOpen(false)}
        side="bottom-left"
        ariaLabel="More group actions"
      >
        <div className="mh">{batch?.batchLabel || "Group actions"}</div>
        {(activeView !== "map" || isPhoneViewport) && !isLocked ? (
          <>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMoreMenuOpen(false);
                openAddPlotMode();
              }}
            >
              <Plus size={17} weight="light" aria-hidden="true" />
              <span>Add plot</span>
              <span className="small ml-auto">on the map</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMoreMenuOpen(false);
                openUploadModal(false);
              }}
            >
              <UploadSimple size={17} weight="light" aria-hidden="true" />
              <span>Upload plots</span>
            </button>
            <div className="divider my-1.5" />
          </>
        ) : null}
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            setMoreMenuOpen(false);
            setNewGroupThenAdd(false);
            setNewGroupInput("");
            setNewGroupOpen(true);
          }}
        >
          <Plus size={17} weight="light" aria-hidden="true" />
          <span>New group</span>
        </button>
        <button
          type="button"
          role="menuitem"
          disabled={!batch || duplicating}
          style={!batch || duplicating ? { opacity: 0.45 } : undefined}
          onClick={() => {
            if (!batch || duplicating) return;
            setMoreMenuOpen(false);
            void handleDuplicateAsNewDraft();
          }}
        >
          <Copy size={17} weight="light" aria-hidden="true" />
          <span>{duplicating ? wm.duplicatingDraftBtn : wm.duplicateAsDraftBtn}</span>
        </button>
        <button
          type="button"
          role="menuitem"
          disabled={!batch || isLocked}
          style={!batch || isLocked ? { opacity: 0.45 } : undefined}
          onClick={() => {
            if (!batch || isLocked) return;
            setMoreMenuOpen(false);
            setRenameInput(batch.batchLabel);
            setRenameOpen(true);
          }}
        >
          <PencilSimple size={17} weight="light" aria-hidden="true" />
          <span>Rename</span>
          {isLocked ? <span className="small ml-auto">locked</span> : null}
        </button>
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            setMoreMenuOpen(false);
            const brandSlug = BRAND.appName.toLowerCase().replace(/[^a-z0-9]+/g, "-");
            downloadBlobFile(
              buildSamplePlotsCsv(),
              `${brandSlug}-sample-plots.csv`,
              "text/csv;charset=utf-8",
            );
            showToast("Sample CSV downloaded", "check-circle");
          }}
        >
          <FileCsv size={17} weight="light" aria-hidden="true" />
          <span>Download sample CSV</span>
        </button>
        <div className="divider my-1.5" />
        <button
          type="button"
          role="menuitem"
          disabled={!batch || isLocked}
          style={
            !batch || isLocked
              ? { opacity: 0.45 }
              : { color: "var(--block)" }
          }
          onClick={() => {
            if (!batch || isLocked) return;
            setMoreMenuOpen(false);
            setDeleteOpen(true);
          }}
        >
          <Trash size={17} weight="light" aria-hidden="true" />
          <span>Delete draft</span>
          {isLocked ? <span className="small ml-auto">locked</span> : null}
        </button>
        <button
          type="button"
          role="menuitem"
          style={{ color: "var(--block)" }}
          onClick={() => {
            setMoreMenuOpen(false);
            setResetOpen(true);
          }}
        >
          <ArrowCounterClockwise size={17} weight="light" aria-hidden="true" />
          <span>Reset workspace</span>
        </button>
        {isLocked ? (
          <div className="small px-2.5 pb-1 pt-1.5">
            Approved groups can&apos;t be renamed or deleted.
          </div>
        ) : null}
      </PopoverMenu>

      {/* Top-center view tabs */}
      <nav className="viewnav" aria-label="Views">
        <SegmentedControl
          tone="dark"
          ariaLabel="Forest Watch views"
          value={activeView}
          onChange={(next) => {
            if (next !== "map") closeAddPlotMode();
            setActiveView(next);
          }}
          options={[
            {
              value: "map",
              label: wm.tabMap,
              icon: <MapTrifold size={17} weight="light" aria-hidden="true" />,
            },
            {
              value: "volume",
              label: wm.tabVolume,
              icon: <Scales size={17} weight="light" aria-hidden="true" />,
            },
            {
              value: "export",
              label: (
                <span className="inline-flex items-center gap-1">
                  <span>{wm.tabExport.replace(" (TRACES)", "")}</span>
                  <span className="trx">(TRACES)</span>
                </span>
              ),
              icon: <Export size={17} weight="light" aria-hidden="true" />,
              badge:
                flaggedCount > 0 && !isLocked ? (
                  <span className="cnt">{flaggedCount}</span>
                ) : null,
            },
          ]}
        />
      </nav>

      <div className="tr-tools">
        <IconButton
          id="showList"
          aria-label="Show or hide plot list"
          title="Show or hide plot list"
          onClick={() => {
            if (lpSize === "min") restoreLp();
            else setLpSize("min");
          }}
        >
          <SidebarSimple size={19} weight="light" aria-hidden="true" />
        </IconButton>
      </div>

      {/* Phone 4-tab bottom navigation (replaces rail + view tabs) */}
      <nav className="mnav" id="mnav" aria-label="Views">
        <button
          type="button"
          data-v="map"
          aria-current={activeView === "map" ? "page" : undefined}
          onClick={() => setActiveView("map")}
        >
          <span className="mi">
            <MapTrifold size={21} weight="light" aria-hidden="true" />
          </span>
          <span>{wm.navMapShort}</span>
        </button>
        <button
          type="button"
          data-v="volume"
          aria-current={activeView === "volume" ? "page" : undefined}
          onClick={() => {
            closeAddPlotMode();
            setActiveView("volume");
          }}
        >
          <span className="mi">
            <Scales size={21} weight="light" aria-hidden="true" />
          </span>
          <span>{wm.navVolumeShort}</span>
        </button>
        <button
          type="button"
          data-v="export"
          aria-current={activeView === "export" ? "page" : undefined}
          onClick={() => {
            closeAddPlotMode();
            setActiveView("export");
          }}
        >
          <span className="mi">
            <Export size={21} weight="light" aria-hidden="true" />
            {flaggedCount > 0 && !isLocked ? (
              <b className="nb" id="mFlag">
                {flaggedCount}
              </b>
            ) : null}
          </span>
          <span>{wm.navExportShort}</span>
        </button>
        <button
          type="button"
          data-a="atlas"
          onClick={() => setAssistantOpen((prev) => !prev)}
        >
          <span className="mi">
            <AssistantOrb size="sm" customPx={24} state={assistantOrbState} />
          </span>
          <span>{BRAND.assistantName}</span>
        </button>
      </nav>

      {/* Left 3-size Plots / Detail / Add-Plot Panel */}
      <Panel
        panelKey="watch-list"
        panelRef={lpPanelRef}
        topSlot={<BottomSheetHandle controller={lpSheet} />}
        tabLabel="Plots"
        tabIcon={<ListBullets size={17} weight="light" aria-hidden="true" />}
        tabTop="154px"
        size={lpSize}
        onSizeChange={setLpSize}
        sizerEnabled
        className="lp"
        ariaLabel="Plots"
      >
        {leftMode === "detail" && selectedPlot ? (
          <PlotDetailPanel
            key={selectedPlot.id}
            plot={selectedPlot}
            plotNumber={activePlots.findIndex((p) => p.id === selectedPlot.id) + 1}
            totalPlots={activePlots.length}
            groupName={batch?.batchLabel || "Current group"}
            isLocked={Boolean(isLocked)}
            onBack={() => {
              setSelectedPlotId(null);
              setLeftMode("list");
              mapHandleRef.current?.fitPlots();
            }}
            onAskAboutPlot={(plot) => {
              setSelectedPlotId(plot.id);
              setAssistantFocusedPlotId(plot.id);
              setPlotFocusDismissed(false);
              screenContextRef.current = {
                ...screenContextRef.current,
                selected_plot_id: plot.id,
                selected_plot_ref: plot.plotRef,
              };
              setAssistantInitialPrompt(null);
              setAssistantOpen(true);
            }}
            onConfirmReplanting={handleConfirmReplanting}
            onRemoveFromGroup={handleRemovePlot}
            onInspectPhoto={handleInspectPhoto}
            imageryRefreshing={Boolean(
              batch && refreshingImageryByKey[`${batch.id}:${selectedPlot.id}`],
            )}
            onRefreshImagery={
              batch?.isBackendSynced &&
              batch.status !== "PROCESSING" &&
              !isOffline
                ? (plotId, force) =>
                    handleRefreshPlotImagery(plotId, { force, manual: true })
                : undefined
            }
          />
        ) : leftMode === "add" ? (
          <AddPlotPanel
            groupName={batch?.batchLabel || "Current group"}
            addedCount={addedRelayCount}
            way={addWay}
            draft={addPlotDraft}
            draftGeometry={draftGeometry}
            draftVertexCount={draftVertexCount}
            draftEstimatedHa={draftEstimatedHa}
            saving={addSaving}
            isOffline={isOffline}
            onDraftChange={setAddPlotDraft}
            onResetDraft={() => setAddPlotDraft(EMPTY_ADD_PLOT_DRAFT)}
            onWayChange={(nextWay) => setAddWay(nextWay)}
            onDraftGeometrySet={(geom, mode) => {
              setDraftGeometry(geom);
              setAddPlotDraft((prev) =>
                prev.locationMismatchWarning ? { ...prev, locationMismatchWarning: null } : prev,
              );
              if (!geom) {
                setDraftVertexCount(0);
                setDraftEstimatedHa(null);
                mapHandleRef.current?.clearDraft();
              }
              if (mode) setDraftMode(mode);
            }}
            onUndoVertex={() => mapHandleRef.current?.undoDraftVertex()}
            onFlyToLatLon={(lat, lon, zoom) =>
              mapHandleRef.current?.flyToLatLon(lat, lon, zoom)
            }
            onBack={closeAddPlotMode}
            onSave={handleSaveRelayPlot}
          />
        ) : (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="ph-head">
              <h2>
                {wm.plotsHeading} <span className="count">{activePlots.length}</span>
              </h2>
              <span className="small inline-flex items-center gap-1">
                <Clock size={14} weight="light" aria-hidden="true" />
                <span>
                  Checked {formatCheckedLabel(batch?.completedAt || batch?.createdAt)}
                </span>
              </span>
              <span className="grow" />
            </div>

            {isOffline ? (
              <div className="mb-2.5">
                <StatusBanner tone="review">
                  {interpolate(messages.common.offlineNotice, {
                    assistant: BRAND.assistantName,
                  })}
                </StatusBanner>
              </div>
            ) : null}

            {quotaNotice ? (
              <div className="mb-2.5">
                <StatusBanner tone="review">
                  {interpolate(messages.common.quotaNotice, {
                    assistant: BRAND.assistantName,
                  })}
                </StatusBanner>
              </div>
            ) : null}

            {batch?.status === "PROCESSING" && !uploadOpen ? (
              <div className="mb-2.5 grid gap-1.5 rounded-[14px] bg-[var(--surface-2)] p-3">
                <div className="flex items-center justify-between text-xs font-medium text-[var(--ink)]">
                  <span>
                    {interpolate(wm.processingProgress, {
                      done: Math.min(batch.completedPlots, Math.max(1, batch.totalPlots)),
                      total: Math.max(1, batch.totalPlots),
                    })}
                  </span>
                  <span className="num text-[var(--muted)]">{batch.progressPct}%</span>
                </div>
                <div className="pbar">
                  <i style={{ width: `${Math.min(100, Math.max(5, batch.progressPct))}%` }} />
                </div>
              </div>
            ) : null}

            {batch?.status === "FAILED" ? (
              <div className="mb-2.5">
                <StatusBanner
                  tone="block"
                  title={wm.failedBatchTitle}
                  action={
                    <button
                      type="button"
                      className="btn btn-line btn-sm"
                      onClick={() => {
                        void (async () => {
                          const token = await getCurrentIdToken();
                          if (token && batch) {
                            await loadBatchById(token, batch.id);
                          }
                        })();
                      }}
                    >
                      {wm.retryBatchBtn}
                    </button>
                  }
                >
                  {batch.errorMessage || wm.failedBatchFallback}
                </StatusBanner>
              </div>
            ) : null}

            <div className="lockbar">
              <div className="lockbar-copy">
                <LockSimple
                  size={17}
                  weight="fill"
                  className="lockbar-icon"
                  aria-hidden="true"
                />
                <div>
                  <div>
                    {interpolate(wm.approvedLockedBanner, {
                      officer: batch?.signedByName || "Compliance officer",
                    })}
                  </div>
                  <div className="lockbar-sub">{wm.approvedLockedExplain}</div>
                </div>
              </div>
              <div className="lockbar-actions">
                <button
                  type="button"
                  className="btn btn-lime btn-sm"
                  disabled={duplicating}
                  onClick={() => void handleDuplicateAsNewDraft()}
                >
                  <Copy size={14} weight="light" aria-hidden="true" />
                  <span>{duplicating ? wm.duplicatingDraftBtn : wm.duplicateAsDraftBtn}</span>
                </button>
              </div>
            </div>

            <label className="search input h-[44px]">
              <MagnifyingGlass
                size={18}
                weight="light"
                className="adorn"
                aria-hidden="true"
              />
              <input
                value={searchQuery}
                onChange={(e) => {
                  setHighlightedPlotIds(null);
                  setSearchQuery(e.target.value);
                }}
                placeholder={wm.searchPlaceholder}
                aria-label={wm.searchPlaceholder}
              />
            </label>

            <div className="filters">
              <button
                type="button"
                aria-pressed={plotFilter === "all" && !highlightedPlotIds}
                onClick={() => {
                  setHighlightedPlotIds(null);
                  setPlotFilter("all");
                }}
              >
                {wm.filterAll}
              </button>
              <button
                type="button"
                aria-pressed={plotFilter === "pass"}
                onClick={() => {
                  setHighlightedPlotIds(null);
                  setPlotFilter("pass");
                }}
              >
                <span className="dot pass" />
                <span>{wm.filterReady}</span>
              </button>
              <button
                type="button"
                aria-pressed={plotFilter === "review"}
                onClick={() => {
                  setHighlightedPlotIds(null);
                  setPlotFilter("review");
                }}
              >
                <span className="dot review" />
                <span>{wm.filterReview}</span>
              </button>
              <button
                type="button"
                aria-pressed={plotFilter === "block"}
                onClick={() => {
                  setHighlightedPlotIds(null);
                  setPlotFilter("block");
                }}
              >
                <span className="dot block" />
                <span>{wm.filterNotReady}</span>
              </button>
              <button
                type="button"
                aria-pressed={plotFilter === "near"}
                onClick={() => {
                  setHighlightedPlotIds(null);
                  setPlotFilter("near");
                }}
              >
                <TreeEvergreen size={15} weight="light" aria-hidden="true" />
                <span>{wm.filterNear}</span>
              </button>
            </div>

            {highlightedPlotIds && highlightedPlotIds.length > 0 ? (
              <div className="mb-2 flex items-center justify-between gap-2 rounded-[10px] bg-[var(--surface-2)] px-2.5 py-1.5 text-xs">
                <span>Showing {filteredPlots.length} matched plot(s)</span>
                <button
                  type="button"
                  className="btn btn-line btn-sm"
                  onClick={() => setHighlightedPlotIds(null)}
                >
                  Show all
                </button>
              </div>
            ) : null}

            <div className="plist">
              {activePlots.length === 0 ? (
                <div className="card-2 nop">
                  <MapPinArea size={30} weight="light" aria-hidden="true" />
                  <b className="font-semibold">No plots in this group yet</b>
                  <span className="small">
                    Add plots one by one, or upload a file with many plots.
                  </span>
                  <div className="flex flex-wrap justify-center gap-2">
                    <button
                      type="button"
                      className="btn btn-lime btn-sm"
                      disabled={isLocked}
                      onClick={() => openAddPlotMode()}
                    >
                      <Plus size={15} weight="regular" aria-hidden="true" />
                      <span>{wm.addPlotBtn}</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-line btn-sm"
                      disabled={isLocked}
                      onClick={() => openUploadModal(false)}
                    >
                      <UploadSimple size={15} weight="light" aria-hidden="true" />
                      <span>{wm.uploadPlotsBtn}</span>
                    </button>
                  </div>
                </div>
              ) : filteredPlots.length === 0 ? (
                <div className="card-2 grid justify-items-center gap-2 p-5 text-center">
                  <MagnifyingGlass
                    size={28}
                    weight="light"
                    className="text-[var(--faint)]"
                    aria-hidden="true"
                  />
                  <b className="text-[14px] font-semibold">{wm.emptyFilterTitle}</b>
                  <p className="small m-0">{wm.emptyFilterBody}</p>
                  <button
                    type="button"
                    className="btn btn-line btn-sm"
                    onClick={() => {
                      setSearchQuery("");
                      setPlotFilter("all");
                    }}
                  >
                    {messages.common.clearFilters}
                  </button>
                </div>
              ) : (
                filteredPlots.map((plot) => {
                  const st = statusKeyOf(plot);
                  return (
                    <button
                      key={plot.id}
                      type="button"
                      className={`pc ${st}`}
                      aria-current={plot.id === selectedPlotId ? "true" : undefined}
                      onClick={() => selectPlot(plot)}
                    >
                      <span className="shape">
                        <PlotThumbSvg plot={plot} />
                      </span>
                      <span>
                        <b>{plot.plotRef}</b>
                        <span className="l2">
                          {plot.farmerName} | {plot.gnDivision}
                        </span>
                        <span className="l3">
                          <span className={`chip st-${st}`}>
                            {st === "pass" ? (
                              <CheckCircle size={14} weight="fill" aria-hidden="true" />
                            ) : st === "review" ? (
                              <WarningCircle size={14} weight="fill" aria-hidden="true" />
                            ) : (
                              <XCircle size={14} weight="fill" aria-hidden="true" />
                            )}
                            <span>{statusLabelOf(st)}</span>
                          </span>
                          {plot.permitType ? (
                            <span className="chip chip-line">
                              {plot.permitType === "RP"
                                ? "Replanting permit"
                                : "New planting permit"}
                            </span>
                          ) : null}
                        </span>
                      </span>
                      <span className="side">
                        <span className="ha">{plot.areaHa.toFixed(2)} ha</span>
                        <span className="small">
                          {plot.wdpaOverlap
                            ? "In reserve"
                            : `${plot.nearestReserveKm.toFixed(1)} km to reserve`}
                        </span>
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )}
      </Panel>

      {/* Right summary & alerts cards */}
      <aside className={`rc ${rcWide ? "wide" : ""}`} aria-label="Group summary">
        <section className={`sc panel ${sumCardMin ? "min" : ""}`}>
          <div className="sc-h">
            <h3>
              <ChartDonut size={19} weight="light" className="ph-light" aria-hidden="true" />
              <span>This group</span>
            </h3>
            <IconButton
              flat
              aria-label={rcWide ? "Make narrower" : "Make wider"}
              title={rcWide ? "Make narrower" : "Make wider"}
              onClick={toggleRcWide}
            >
              {rcWide ? (
                <ArrowsInLineHorizontal size={15} weight="light" aria-hidden="true" />
              ) : (
                <ArrowsOutLineHorizontal size={15} weight="light" aria-hidden="true" />
              )}
            </IconButton>
            <IconButton
              flat
              aria-label={sumCardMin ? "Expand" : "Minimise"}
              title={sumCardMin ? "Expand" : "Minimise"}
              onClick={() => setSumCardMin((prev) => !prev)}
            >
              {sumCardMin ? (
                <Plus size={15} weight="light" aria-hidden="true" />
              ) : (
                <Minus size={15} weight="light" aria-hidden="true" />
              )}
            </IconButton>
          </div>
          <div className="sc-b kpis">
            <div className="kpi good">
              <span className="ti">
                <TreeEvergreen size={20} weight="light" aria-hidden="true" />
              </span>
              <span className="v">
                <CountUpNumber value={kpis.forestFreeHa} decimals={2} />
                <small>ha</small>
              </span>
              <span className="l">Forest-free land checked</span>
            </div>
            <div className="kpi bad">
              <span className="ti">
                <WarningOctagon size={20} weight="light" aria-hidden="true" />
              </span>
              <span className="v">
                <CountUpNumber value={kpis.insideProtectedHa} decimals={2} />
                <small>ha</small>
              </span>
              <span className="l">
                Inside protected forest | nearest: {kpis.nearestName}
              </span>
            </div>
            <div className="kpi neutral">
              <span className="ti">
                <Plant size={20} weight="light" aria-hidden="true" />
              </span>
              <span className="v">
                <CountUpNumber value={kpis.farmersKept} decimals={0} />
                <small>farmers</small>
              </span>
              <span className="l">
                Kept selling after replanting was confirmed
              </span>
            </div>
          </div>
        </section>

        <section className={`sc panel ${alertsCardMin ? "min" : ""}`}>
          <div className="sc-h">
            <h3>
              <Siren size={19} weight="light" className="ph-light" aria-hidden="true" />
              <span>{wm.alertsTitle}</span>
              <Chip variant={alertsHeaderVariant} className="h-[22px]">
                {displayedAlerts.length}
              </Chip>
            </h3>
            <IconButton
              flat
              aria-label={alertsCardMin ? "Expand" : "Minimise"}
              title={alertsCardMin ? "Expand" : "Minimise"}
              onClick={() => setAlertsCardMin((prev) => !prev)}
            >
              {alertsCardMin ? (
                <Plus size={15} weight="light" aria-hidden="true" />
              ) : (
                <Minus size={15} weight="light" aria-hidden="true" />
              )}
            </IconButton>
          </div>
          <div className="sc-b">
            {displayedAlerts.length > 0 ? (
              <div>
                {displayedAlerts.slice(0, 4).map((alert) => {
                  const targetPlot = activePlots.find(
                    (p) => p.id === alert.plot_id || p.plotRef === alert.plot_ref,
                  );
                  const isBufferMonitoring =
                    alert.severity !== "RED" &&
                    !alert.wdpa_overlap &&
                    (Boolean(alert.is_buffer_monitoring) ||
                      (targetPlot
                        ? effectiveVerdict(targetPlot) === "GREEN"
                        : alert.post_2020_loss_ha <= 0 &&
                          alert.nearest_reserve_km !== null &&
                          alert.nearest_reserve_km <= 3.0));
                  const alertClass =
                    alert.severity === "RED"
                      ? "alert"
                      : isBufferMonitoring
                        ? "alert info"
                        : "alert amber";

                  return (
                    <div key={alert.alert_id} className={alertClass}>
                      <div className="ah">
                        {isBufferMonitoring ? (
                          <ShieldCheck size={16} weight="fill" aria-hidden="true" />
                        ) : (
                          <WarningOctagon size={16} weight="fill" aria-hidden="true" />
                        )}
                        <span>
                          {alert.plot_ref} | {alert.gn_division}
                        </span>
                      </div>
                      {isBufferMonitoring ? (
                        <span className="chip st-pass self-start text-[11.5px]">
                          {wm.bufferMonitoringBadge}
                        </span>
                      ) : null}
                      <p>{alert.summary}</p>
                      <div className="ab">
                        {targetPlot ? (
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => selectPlot(targetPlot)}
                          >
                            <CrosshairSimple size={14} weight="light" aria-hidden="true" />
                            <span>Show</span>
                          </button>
                        ) : null}
                        <a
                          href={alert.wa_me_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn btn-sm"
                        >
                          <WhatsappLogo size={14} weight="light" aria-hidden="true" />
                          <span>WhatsApp</span>
                        </a>
                        <button
                          type="button"
                          className="btn btn-sm"
                          title="Alert report with no personal data"
                          onClick={() => setSummaryOpen(true)}
                        >
                          <FileArrowDown size={14} weight="light" aria-hidden="true" />
                          <span>Report</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="card-2 flex items-start gap-2.5 p-3.5">
                <ShieldCheck
                  size={24}
                  weight="light"
                  className="shrink-0 text-[var(--pass)]"
                  aria-hidden="true"
                />
                <div className="grid gap-0.5">
                  <b className="text-[13px] font-semibold text-[var(--ink)]">
                    {wm.noAlertsTitle}
                  </b>
                  <span className="small">{wm.noAlertsBody}</span>
                </div>
              </div>
            )}

            <div className="mt-2.5 flex flex-wrap gap-1.5">
              <button
                type="button"
                className="btn btn-line btn-sm"
                disabled={watchdogScanning || !batch}
                onClick={() => void handleWatchdogScan()}
              >
                {watchdogScanning ? (
                  <span className="spin" />
                ) : (
                  <Scan size={15} weight="light" aria-hidden="true" />
                )}
                <span>
                  {watchdogScanning
                    ? "Scanning satellite images..."
                    : "Scan for forest clearing"}
                </span>
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setSummaryOpen(true)}
              >
                <FileText size={15} weight="light" aria-hidden="true" />
                <span>{wm.summaryCta}</span>
              </button>
            </div>
          </div>
        </section>
      </aside>

      {/* Bottom map command bar + plot navigator + map controls */}
      <button
        type="button"
        className="watch-layer-btn watch-layer-mobile"
        aria-pressed={showReserves}
        aria-label={
          showReserves
            ? messages.common.hideProtectedForests
            : messages.common.showProtectedForests
        }
        onClick={() => setShowReserves((prev) => !prev)}
      >
        <span className="wl-dot" aria-hidden="true" />
        <TreeEvergreen size={15} weight="light" aria-hidden="true" />
        <span>{messages.common.protectedForestsLayer}</span>
      </button>

      <div ref={watchDockRef} className="watch-bottom-dock">
        <div className="watch-dock-controls">
          <div className="stepper glass-dark" role="group" aria-label="Plot navigator">
            <span className="design-only proposed">proposed</span>
            <button
              type="button"
              aria-label="Previous plot"
              disabled={activePlots.length === 0}
              onClick={() => stepPlot(-1)}
            >
              <CaretLeft size={15} weight="regular" aria-hidden="true" />
            </button>
            <span className="sv">
              <span className="sr-only" aria-live="polite" aria-atomic="true">
                {plotCounterAriaLabel}
              </span>
              <span className="sv-full" aria-hidden="true">
                <b>{currentPlotIndex}</b> of {activePlots.length}{" "}
                {activePlots.length === 1 ? "plot" : "plots"}
              </span>
              <span className="sv-compact" aria-hidden="true">
                <b>{currentPlotIndex}</b>/{activePlots.length}
              </span>
            </span>
            <button
              type="button"
              aria-label="Next plot"
              disabled={activePlots.length === 0}
              onClick={() => stepPlot(1)}
            >
              <CaretRight size={15} weight="regular" aria-hidden="true" />
            </button>
          </div>

          <form
            className="cmdbar glass-dark"
            autoComplete="off"
            onSubmit={(e) => {
              e.preventDefault();
              const q =
                cmdInput.trim() || "Show plots within 3 km of Sinharaja";
              setCmdInput("");
              setAssistantInitialPrompt(q);
              setAssistantOpen(true);
            }}
          >
            <button
              type="button"
              className="cmdbar-trigger"
              aria-label={assistantTriggerLabel}
              title={assistantTriggerLabel}
              aria-expanded={assistantOpen}
              onClick={() => setAssistantOpen((prev) => !prev)}
            >
              <AssistantOrb size="sm" state={assistantOrbState} />
              <span className="cmdbar-trigger-label">{askAssistantLabel}</span>
            </button>
            <input
              className="cmdbar-input"
              value={cmdInput}
              onChange={(e) => setCmdInput(e.target.value)}
              placeholder={`Ask ${BRAND.assistantName}: "Show plots within 3 km of Sinharaja"`}
              aria-label={askAssistantLabel}
            />
            <button type="submit" className="btn btn-lime btn-sm cmdbar-submit">
              Ask
            </button>
          </form>
        </div>

        <div className="mapctl">
          <button
            type="button"
            className="watch-layer-btn"
            aria-pressed={showReserves}
            aria-label={
              showReserves
                ? messages.common.hideProtectedForests
                : messages.common.showProtectedForests
            }
            title={
              showReserves
                ? messages.common.hideProtectedForests
                : messages.common.showProtectedForests
            }
            onClick={() => setShowReserves((prev) => !prev)}
          >
            <span className="wl-dot" aria-hidden="true" />
            <TreeEvergreen size={17} weight="light" aria-hidden="true" />
            <span>{messages.common.protectedForestsLayer}</span>
          </button>

          <div className={`legend ${legendOpen ? "on" : ""}`}>
            <button
              type="button"
              className="lgbtn"
              aria-expanded={legendOpen}
              onClick={() => setLegendOpen((prev) => !prev)}
            >
              <StackSimple size={17} weight="light" aria-hidden="true" />
              <span>Map key</span>
            </button>
            <div className="lg-b panel">
              <div className="li">
                <span
                  className="sw"
                  style={{
                    borderColor: "#3FD08A",
                    background: "rgba(63,208,138,.25)",
                  }}
                />
                <span>Ready</span>
              </div>
              <div className="li">
                <span
                  className="sw"
                  style={{
                    borderColor: "#F5B53C",
                    background: "rgba(245,181,60,.25)",
                  }}
                />
                <span>Needs review</span>
              </div>
              <div className="li">
                <span
                  className="sw"
                  style={{
                    borderColor: "#FF5A4C",
                    background: "rgba(255,90,76,.35)",
                  }}
                />
                <span>Not ready</span>
              </div>
              <div className="li">
                <span
                  className="sw"
                  style={{
                    borderColor: "#FF7A66",
                    borderStyle: "dashed",
                    background: "rgba(255,90,76,.08)",
                  }}
                />
                <span>Protected forest</span>
              </div>
              <p className="small m-0 mt-1">
                Showing nearby reserves. Every plot is checked against all of Sri Lanka&apos;s reserves.
              </p>
            </div>
          </div>

          <div className="zoomp">
            <button
              type="button"
              aria-label="Zoom in"
              onClick={() => mapHandleRef.current?.zoomIn()}
            >
              <Plus size={18} weight="light" aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="Zoom out"
              onClick={() => mapHandleRef.current?.zoomOut()}
            >
              <Minus size={18} weight="light" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {/* Mini map + Work views */}
      {activeView !== "map" && batch ? (
        <WatchMiniMap
          plots={batch.plots}
          reserves={reservesGeoJson}
          onOpenMap={() => setActiveView("map")}
          onSelectPlot={selectPlot}
        />
      ) : null}

      {activeView === "volume" && batch ? (
        <VolumeChecksView
          key={batch.id}
          batch={batch}
          isLocked={Boolean(isLocked)}
          duplicating={duplicating}
          ledgerYear={ledgerYear}
          ledgerEntries={ledgerEntries}
          savingCustoms={customsSaving}
          onSaveCustoms={handleSaveCustoms}
          onDuplicateAsDraft={() => void handleDuplicateAsNewDraft()}
          onRequestResetWorkspace={() => setResetOpen(true)}
        />
      ) : null}

      {activeView === "export" && batch ? (
        <ExportSignOffView
          key={batch.id}
          batch={batch}
          isLocked={Boolean(isLocked)}
          duplicating={duplicating}
          signing={signing}
          exportBusy={exportBusy}
          signOffError={signOffError}
          onOpenPlot={selectPlot}
          onSignOff={handleSignOff}
          onDuplicateAsDraft={() => void handleDuplicateAsNewDraft()}
          onStartNewGroup={() => {
            setNewGroupThenAdd(false);
            setNewGroupInput("");
            setNewGroupOpen(true);
          }}
          onDownloadTraces={handleDownloadTraces}
          onDownloadDossier={handleDownloadDossier}
          onPrintAuditReport={handlePrintAuditReport}
        />
      ) : null}

      <UploadPlotsModal
        open={uploadOpen}
        firstVisit={uploadFirstVisit}
        isOffline={isOffline}
        hasActiveGroup={Boolean(batch)}
        isCurrentGroupLocked={Boolean(isLocked)}
        currentGroupPlotCount={activePlots.length}
        currentGroupHsCode={batch?.hsCode || "4001"}
        currentGroupPct={batch?.naturalRubberPct || 100}
        isProcessing={batch?.status === "PROCESSING"}
        completedPlots={batch?.completedPlots || 0}
        totalPlots={batch?.totalPlots || 0}
        draftReview={draftPlotsReview}
        onClearDraftReview={() => setDraftPlotsReview(null)}
        onClose={() => {
          setUploadOpen(false);
          setUploadFirstVisit(false);
          setDraftPlotsReview(null);
        }}
        onStartNewGroupAudit={handleStartNewGroupAudit}
        onAppendToCurrentGroup={handleAppendToCurrentGroup}
        onAddOneByOne={(createNewFirst) => {
          if (createNewFirst || !batch) {
            setNewGroupThenAdd(true);
            setNewGroupInput("");
            setNewGroupOpen(true);
          } else {
            openAddPlotMode();
          }
        }}
        onLoadSample={handleLoadSample}
      />

      {/* New Group Dialog */}
      <DialogModal
        open={newGroupOpen}
        onClose={() => {
          setNewGroupOpen(false);
          setNewGroupThenAdd(false);
        }}
        title="New group"
        actions={
          <>
            <button
              type="button"
              className="btn btn-line"
              onClick={() => {
                setNewGroupOpen(false);
                setNewGroupThenAdd(false);
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-lime"
              disabled={!newGroupInput.trim() || dialogBusy}
              onClick={() => void handleCreateGroup()}
            >
              {dialogBusy ? "Creating..." : "Create group"}
            </button>
          </>
        }
      >
        <div className="field">
          <span className="label">Group name</span>
          <label className="input">
            <Stack size={18} weight="light" className="adorn" aria-hidden="true" />
            <input
              value={newGroupInput}
              onChange={(e) => setNewGroupInput(e.target.value)}
              placeholder="e.g. Dec 2026 Shipment #15"
              autoFocus
            />
          </label>
          <span className="hint">
            Name it the way you work: a shipment, an audit, or a watchlist.
          </span>
        </div>
      </DialogModal>

      {/* Rename Group Dialog */}
      <DialogModal
        open={renameOpen}
        onClose={() => setRenameOpen(false)}
        title="Rename group"
        actions={
          <>
            <button
              type="button"
              className="btn btn-line"
              onClick={() => setRenameOpen(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-lime"
              disabled={!renameInput.trim() || dialogBusy}
              onClick={() => void handleRenameGroup()}
            >
              {dialogBusy ? "Saving..." : "Save"}
            </button>
          </>
        }
      >
        <div className="field">
          <span className="label">Group name</span>
          <label className="input">
            <Stack size={18} weight="light" className="adorn" aria-hidden="true" />
            <input
              value={renameInput}
              onChange={(e) => setRenameInput(e.target.value)}
              autoFocus
            />
          </label>
        </div>
      </DialogModal>

      {/* Delete Draft Group Dialog */}
      <DialogModal
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title="Delete this draft group?"
        actions={
          <>
            <button
              type="button"
              className="btn btn-line"
              onClick={() => setDeleteOpen(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-danger"
              disabled={dialogBusy}
              onClick={() => void handleDeleteGroup()}
            >
              <Trash size={16} weight="light" aria-hidden="true" />
              <span>{dialogBusy ? "Deleting..." : "Delete group"}</span>
            </button>
          </>
        }
      >
        <p className="m-0 text-[var(--ink-2)]">
          <b>{batch?.batchLabel}</b> and its {activePlots.length} plots will be deleted. This can&apos;t be undone.
        </p>
      </DialogModal>

      {/* Reset Workspace Dialog */}
      <DialogModal
        open={resetOpen}
        onClose={() => setResetOpen(false)}
        title="Reset your workspace?"
        actions={
          <>
            <button
              type="button"
              className="btn btn-line"
              onClick={() => setResetOpen(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-danger"
              disabled={dialogBusy}
              onClick={() => void handleResetWorkspace()}
            >
              {dialogBusy ? "Resetting..." : "Reset workspace"}
            </button>
          </>
        }
      >
        <p className="m-0 mb-2.5 text-[var(--ink-2)]">
          This deletes your draft and sample groups so you can start fresh.
        </p>
        <div className="card-2 flex items-center gap-2.5 rounded-[12px] p-3">
          <LockSimple
            size={18}
            weight="fill"
            className="shrink-0 text-[var(--forest-3)]"
            aria-hidden="true"
          />
          <span className="small">Approved groups are kept and stay locked.</span>
        </div>
      </DialogModal>

      {/* Forest Department and RDD Summary Dialog */}
      <DialogModal
        open={summaryOpen}
        onClose={() => setSummaryOpen(false)}
        title={wm.summaryModalTitle}
        subtitle={`${summaryData.batchName} | ${summaryData.totalPlots} plots | checked ${summaryData.checkedLabel}`}
        wide
        actions={
          <>
            <button
              type="button"
              className="btn btn-line"
              onClick={() => {
                const txt = buildWatchdogSummaryPlainText(summaryData);
                void navigator.clipboard?.writeText(txt).catch(() => {});
                showToast("Summary copied", "check-circle");
              }}
            >
              <Copy size={16} weight="light" aria-hidden="true" />
              <span>{wm.summaryCopyBtn}</span>
            </button>
            <button
              type="button"
              className="btn btn-lime"
              onClick={() => {
                const html = buildPrintableWatchdogSummaryHtml(summaryData, lang);
                printHtmlDocument(html, "forest-dept-rdd-summary.html");
                showToast("Summary ready to print or save as PDF", "check-circle");
              }}
            >
              <Printer size={16} weight="light" aria-hidden="true" />
              <span>{wm.summaryPrintBtn}</span>
            </button>
          </>
        }
      >
        <div className="mb-3 flex items-center gap-2.5 rounded-[12px] bg-[var(--pass-bg)] px-3 py-2.5">
          <ShieldCheck
            size={18}
            weight="fill"
            className="shrink-0 text-[var(--pass)]"
            aria-hidden="true"
          />
          <span className="small text-[var(--ink)]">{wm.summaryPrivacyBanner}</span>
        </div>
        <div className="overflow-x-auto">
          <table className="sumtab">
            <thead>
              <tr>
                <th>Protected forest</th>
                <th className="n">Inside</th>
                <th className="n">Within 3 km</th>
                <th className="n">3-10 km</th>
                <th className="n">Over 10 km</th>
              </tr>
            </thead>
            <tbody>
              {summaryData.rows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="small py-3">
                    No active plots in this group.
                  </td>
                </tr>
              ) : (
                summaryData.rows.map((row) => (
                  <tr key={row.reserveName}>
                    <td>{row.reserveName}</td>
                    <td className="n">{row.inside}</td>
                    <td className="n">{row.within3Km}</td>
                    <td className="n">{row.from3To10Km}</td>
                    <td className="n">{row.over10Km}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        {summaryData.nearPlots.length > 0 ? (
          <>
            <div className="label mb-1.5 mt-3.5">
              Plots inside or within 3 km
            </div>
            <ul className="small m-0 grid gap-1 pl-4">
              {summaryData.nearPlots.map((p) => (
                <li key={p.plotRef}>
                  {p.plotRef} | {p.gnDivision}, {p.district} | {p.distanceText}{" "}
                  {p.reserveName}
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </DialogModal>

      {/* Profile and Organisation Dialog */}
      <DialogModal
        open={profileOpen}
        onClose={() => setProfileOpen(false)}
        title={messages.profile.title}
        subtitle={messages.profile.subtitle}
        wide
      >
        <ProfileOrganisationCard
          idToken={idToken}
          email={authUser.email}
          displayName={authUser.displayName}
          workspace={workspaceProfile}
          summary={computedProfileSummary}
          compact
          onProfileUpdated={(nextWorkspace, nextSummary) => {
            setWorkspaceProfile(nextWorkspace);
            setProfileSummary(nextSummary);
          }}
          onSignOut={async () => {
            setProfileOpen(false);
            await signOutUser();
          }}
        />
      </DialogModal>

      {(() => {
        const focusedRecord =
          (assistantFocusedPlotId
            ? activePlots.find((p) => p.id === assistantFocusedPlotId) ?? null
            : null) ?? (!plotFocusDismissed ? selectedPlot : null);
        const focusedPlotProp: AssistantFocusedPlot | null = focusedRecord
          ? {
              plotId: focusedRecord.id,
              plotRef: focusedRecord.plotRef,
              status: statusKeyOf(focusedRecord),
              statusLabel: statusLabelOf(statusKeyOf(focusedRecord)),
              village: focusedRecord.gnDivision || focusedRecord.district,
            }
          : null;

        const localOpener = buildLocalWatchOpener(
          activePlots.map((p) => ({
            plotRef: p.plotRef,
            verdict: p.verdict,
            replantingConfirmed: p.replantingConfirmed,
            wdpaOverlap: p.wdpaOverlap,
            nearestReserveKm: p.nearestReserveKm,
            nearestReserveName: p.nearestReserveName,
          })),
          batch?.batchLabel,
          Boolean(isLocked),
          lang,
        );
        const useBackendOpener =
          Boolean(batch?.isBackendSynced) &&
          Boolean(groupOpener) &&
          groupOpener?.lang === lang &&
          groupOpener?.data.batch_id === batch?.id &&
          groupOpener?.data.active_plot_count === activePlots.length;
        const openerPayload =
          useBackendOpener && groupOpener
            ? {
                opener_text: groupOpener.data.opener_text,
                suggestions: groupOpener.data.suggestions,
              }
            : localOpener;
        const proactiveOpenerProp: AssistantProactiveOpener = {
          text: openerPayload.opener_text,
          suggestions: openerPayload.suggestions.map((label) => ({
            label,
            query: label,
          })),
        };

        const addPlotCtx = buildWatchAddPlotScreenContext({
          addPlotOpen: leftMode === "add",
          addPlotWay: addWay,
          draft: addPlotDraft,
          draftGeometry,
        });
        const liveWatchScreenContext = {
          batch_id: batch?.isBackendSynced ? batch.id : null,
          batch_label: batch?.batchLabel ?? null,
          batch_status: batch?.status ?? null,
          selected_plot_id: focusedRecord?.id ?? null,
          selected_plot_ref: focusedRecord?.plotRef ?? null,
          active_view: activeView,
          plot_filter: plotFilter,
          is_sample: batch?.isSample ?? false,
          active_plot_count: activePlots.length,
          hs_code: batch?.hsCode ?? null,
          natural_rubber_pct: batch?.naturalRubberPct ?? null,
          net_mass_kg: batch?.netMassKg ?? null,
          ...addPlotCtx,
        };
        screenContextRef.current = liveWatchScreenContext;
        const watchActionRegistry: ClientActionRegistry = {
          CAPTURE_GPS: async (payload) => {
            const targetAcc = Number(payload.accuracy_needed_m) || 20;
            const reading = await captureBestGpsReading(targetAcc, 15000);
            const gpsGeom = buildPointGeometry(reading.lon, reading.lat);
            const liveLocked = isLockedRef.current;
            const liveBatch = batchRef.current;
            if (!liveLocked && liveBatch) {
              openAddPlotMode({ preserveDraft: true });
              setAddWay("gps");
              setDraftMode("pin");
              setDraftGeometry(gpsGeom);
              setAddPlotDraft((prev) =>
                prev.locationMismatchWarning ? { ...prev, locationMismatchWarning: null } : prev,
              );
              mapHandleRef.current?.flyToLatLon(reading.lat, reading.lon, 16);
            }
            screenContextRef.current = {
              ...screenContextRef.current,
              add_plot_open: !liveLocked && Boolean(liveBatch) ? true : screenContextRef.current.add_plot_open,
              add_plot_way: "gps",
              geometry: gpsGeom,
              geometry_type: "Point",
              center: { lat: reading.lat, lon: reading.lon },
              gps_accuracy_m: reading.accuracy_m,
            };
            return {
              lat: reading.lat,
              lon: reading.lon,
              accuracy_m: reading.accuracy_m,
              readings_count: reading.readings_count,
            };
          },
        };
        return (
          <AssistantPanel
            open={assistantOpen}
            onClose={() => setAssistantOpen(false)}
            activeTab="watch"
            idToken={idToken}
            userName={orgName}
            isOffline={isOffline}
            question="How can I help with this group?"
            hint={`${BRAND.assistantName} reads your group and the EU rules, and explains results. It never changes a result, signs off or exports.`}
            suggestions={suggestions}
            proactiveOpener={proactiveOpenerProp}
            focusedPlot={focusedPlotProp}
            onClearFocusedPlot={() => {
              setAssistantFocusedPlotId(null);
              setPlotFocusDismissed(true);
              screenContextRef.current = {
                ...screenContextRef.current,
                selected_plot_id: null,
                selected_plot_ref: null,
              };
            }}
            screenContext={liveWatchScreenContext}
            getScreenContext={() => screenContextRef.current}
            actionRegistry={watchActionRegistry}
            initialPrompt={assistantInitialPrompt}
            onInitialPromptConsumed={() => setAssistantInitialPrompt(null)}
            onUiActions={handleAssistantUiActions}
            onSelectPlot={(summary) => {
              const match = activePlots.find(
                (p) => p.id === summary.plot_id || p.plotRef === summary.plot_ref,
              );
              if (match) selectPlot(match);
            }}
            onOrbStateChange={setAssistantOrbState}
          />
        );
      })()}
    </div>
  );
}
