"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowCounterClockwise,
  ArrowLeft,
  ArrowRight,
  BookmarkSimple,
  BookmarksSimple,
  BookOpenText,
  Buildings,
  Camera,
  CaretDown,
  CaretRight,
  Check,
  CrosshairSimple,
  Eraser,
  FileArrowUp,
  HandPointing,
  Hash,
  House,
  IdentificationCard,
  List,
  MagnifyingGlass,
  MapPin,
  MapPinArea,
  Microphone,
  Minus,
  PencilSimple,
  Plus,
  Polygon,
  Ruler,
  SignIn,
  Sparkle,
  Translate,
  TreeEvergreen,
  UsersThree,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import {
  CheckingScanOverlay,
  CheckingStepsPane,
  mapTraceStepToCheckIndex,
} from "@/components/check/CheckingScanOverlay";
import DeedUploadCard, { type DeedUploadHandle } from "@/components/check/DeedUploadCard";
import OfflineDraftQueueCard from "@/components/check/OfflineDraftQueueCard";
import type {
  MapFocusTarget,
  PlotMapDrawState,
  PlotMapHandle,
} from "@/components/check/PlotMap";
import VerdictResultPanel from "@/components/check/VerdictResultPanel";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import { Button, IconButton } from "@/components/kit/Button";
import { LogoMark } from "@/components/kit/LogoMark";
import { Panel } from "@/components/kit/Panel";
import { PopoverMenu } from "@/components/kit/PopoverMenu";
import { StatusBanner } from "@/components/kit/StatusBanner";
import { useToast } from "@/components/kit/ToastProvider";
import { BottomSheetHandle, useBottomSheet } from "@/components/kit/useBottomSheet";
import { IosInstallHint, PwaInstallButton } from "@/components/pwa/PwaSupport";
import { AppRail, type AppRailItem } from "@/components/shell/AppRail";
import { AssistantOrb, type AssistantOrbState } from "@/components/shell/AssistantOrb";
import {
  AssistantPanel,
  type AssistantSuggestion,
} from "@/components/shell/AssistantPanel";
import { BRAND } from "@/config/brand";
import {
  ApiError,
  auditPlotStream,
  type AtlasProposedPin,
  type AtlasUiAction,
  type DocumentIntakeResult,
  fetchNearbyReserves,
  type GeoJsonGeometry,
  type GnCentroid,
  type LegalityTier,
  type PlotAuditResult,
  type ReserveFeatureCollection,
  searchGnDivisions,
  type TraceStep,
  validatePlotGeometry,
} from "@/lib/api";
import {
  buildPointGeometry,
  buildPolygonGeometry,
  estimatePolygonAreaHa,
  getGeometryCenter,
  parseUploadedMapFile,
  roundCoord6,
  searchOfflineVillages,
} from "@/lib/geo";
import { getSpeechRecognitionLang } from "@/lib/atlasFormatting";
import {
  captureBestGpsReading,
  type ClientActionRegistry,
} from "@/lib/atlasActionExecutor";
import { interpolate } from "@/lib/i18n";
import {
  hasNonEmptyFieldValue,
  isValidRddPermitCode,
  normalizeRddPermitCode,
} from "@/lib/intakeMerge";
import type { CompressedPhotoResult } from "@/lib/imageCompress";
import {
  clearAllOfflineDrafts,
  deleteOfflineDraft,
  listOfflineDrafts,
  type OfflineDraftRecord,
  saveOfflineDraft,
  syncOfflineDrafts,
} from "@/lib/offlineQueue";

const PlotMap = dynamic(() => import("@/components/check/PlotMap"), {
  ssr: false,
  loading: () => (
    <div className="stage">
      <div className="h-full w-full bg-[#132219]" />
    </div>
  ),
});

type WizardStep = 1 | 2 | "check" | 3;
type LocationWay = "gps" | "draw" | "file" | "pin" | null;

function parseOptionalNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number.parseFloat(trimmed);
  return Number.isFinite(num) ? num : null;
}

export default function PlotCheckClient() {
  const searchParams = useSearchParams();
  const { lang, setLang, languages, messages } = useLanguage();
  const { showToast } = useToast();

  const [wizardStep, setWizardStep] = useState<WizardStep>(1);
  const [isOffline, setIsOffline] = useState(false);
  const [quotaNotice, setQuotaNotice] = useState(false);

  const [geometry, setGeometry] = useState<GeoJsonGeometry | null>(null);
  const [activeWay, setActiveWay] = useState<LocationWay>(null);
  const [plotHowText, setPlotHowText] = useState("Marked on the map");
  const [gpsAccuracyMeters, setGpsAccuracyMeters] = useState<number | null>(null);
  const [latInput, setLatInput] = useState("");
  const [lonInput, setLonInput] = useState("");
  const [areaInput, setAreaInput] = useState("1.0");
  const [focusTarget, setFocusTarget] = useState<MapFocusTarget | null>({
    lat: 6.58,
    lon: 80.12,
    zoom: 12,
    seq: 0,
  });
  const [drawState, setDrawState] = useState<PlotMapDrawState>({
    active: false,
    vertexCount: 0,
    pinMode: false,
  });
  const [reserves, setReserves] = useState<ReserveFeatureCollection | null>(null);
  const [showReserves, setShowReserves] = useState(true);
  const [mapNotice, setMapNotice] = useState<string | null>(null);
  const [mapError, setMapError] = useState<string | null>(null);
  const [isLocatingGps, setIsLocatingGps] = useState(false);

  const [villageQuery, setVillageQuery] = useState("");
  const [villageResults, setVillageResults] = useState<GnCentroid[]>([]);
  const [isSearchingVillage, setIsSearchingVillage] = useState(false);
  const [villageNote, setVillageNote] = useState<string | null>(null);
  const [villageOpen, setVillageOpen] = useState(false);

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
  const [discrepancyFields, setDiscrepancyFields] = useState<Set<string>>(new Set());
  const [glowFields, setGlowFields] = useState<Set<string>>(new Set());
  const [pendingOfflinePhoto, setPendingOfflinePhoto] =
    useState<CompressedPhotoResult | null>(null);
  const latestPaperStateRef = useRef({
    ownerName: "",
    acresInput: "",
    roodsInput: "",
    perchesInput: "",
    deedDistrict: "",
    deedGn: "",
    permitCode: "",
    rddReferenceId: "",
    legalityTier: 1 as LegalityTier,
    filledFields: new Set<string>(),
    lowConfFields: new Set<string>(),
    discrepancyFields: new Set<string>(),
  });
  latestPaperStateRef.current = {
    ownerName,
    acresInput,
    roodsInput,
    perchesInput,
    deedDistrict,
    deedGn,
    permitCode,
    rddReferenceId,
    legalityTier,
    filledFields,
    lowConfFields,
    discrepancyFields,
  };

  const [savedOpen, setSavedOpen] = useState(false);
  const [drafts, setDrafts] = useState<OfflineDraftRecord[]>([]);
  const [isSavingOffline, setIsSavingOffline] = useState(false);
  const [isSyncingOffline, setIsSyncingOffline] = useState(false);
  const [queueStatusMessage, setQueueStatusMessage] = useState<string | null>(null);
  const [queueStatusError, setQueueStatusError] = useState<string | null>(null);

  const [checkActiveStep, setCheckActiveStep] = useState(0);
  const [checkCompletedCount, setCheckCompletedCount] = useState(0);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [auditResult, setAuditResult] = useState<PlotAuditResult | null>(null);
  const [proposedPin, setProposedPin] = useState<AtlasProposedPin | null>(null);
  const [walkMode, setWalkMode] = useState(false);
  const [walkCorners, setWalkCorners] = useState<[number, number][]>([]);
  const [walkBusy, setWalkBusy] = useState(false);
  const [walkVoiceActive, setWalkVoiceActive] = useState(false);

  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantOrbState, setAssistantOrbState] =
    useState<AssistantOrbState>("idle");
  const [voiceTriggerSeq, setVoiceTriggerSeq] = useState(0);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileLangMenuOpen, setMobileLangMenuOpen] = useState(false);

  const mapHandleRef = useRef<PlotMapHandle | null>(null);
  const deedUploadRef = useRef<DeedUploadHandle | null>(null);
  const wizardBodyRef = useRef<HTMLDivElement | null>(null);
  const mapNoticeRef = useRef<HTMLDivElement | null>(null);
  const villageFallbackRef = useRef<HTMLDetailsElement | null>(null);
  const wzPanelRef = useRef<HTMLElement | null>(null);
  const mobileMenuBtnRef = useRef<HTMLButtonElement | null>(null);
  const seqCounterRef = useRef(1);
  const isSyncingRef = useRef(false);
  const glowTimerRef = useRef<number | null>(null);
  const screenContextRef = useRef<Record<string, unknown>>({});
  const walkRecRef = useRef<{ stop: () => void; abort: () => void } | null>(null);

  const wzSheet = useBottomSheet({
    panelRef: wzPanelRef,
    start: 1,
    snaps: () => [
      150,
      Math.round(window.innerHeight * 0.58),
      window.innerHeight - 60,
    ],
    onChange: (_idx, height) => {
      if (typeof document !== "undefined") {
        document.documentElement.style.setProperty("--sheet", `${height}px`);
      }
    },
    dragAriaLabel: messages.common.dragToResize,
  });
  const setWzSnap = wzSheet.set;

  useEffect(() => {
    return () => {
      if (typeof document !== "undefined") {
        document.documentElement.style.removeProperty("--sheet");
      }
    };
  }, []);

  useEffect(() => {
    const paramLang = searchParams.get("lang");
    if (paramLang === "en" || paramLang === "si" || paramLang === "ta") {
      setLang(paramLang);
    }
  }, [searchParams, setLang]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.body.classList.add("app");
    return () => {
      document.body.classList.remove("app");
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    setIsOffline(!window.navigator.onLine);
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  useEffect(() => {
    let active = true;
    void listOfflineDrafts()
      .then((records) => {
        if (active) setDrafts(records);
      })
      .catch(() => {
        // Ignore IndexedDB unavailability.
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (glowTimerRef.current) {
        window.clearTimeout(glowTimerRef.current);
      }
    };
  }, []);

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
    return () => {
      if (walkRecRef.current) {
        try {
          walkRecRef.current.abort();
        } catch {
          // Ignore stop errors on unmount.
        }
        walkRecRef.current = null;
      }
    };
  }, [loadReservesForCoord]);

  function triggerMapFocus(lat: number, lon: number, zoom = 15) {
    seqCounterRef.current += 1;
    setFocusTarget({ lat, lon, zoom, seq: seqCounterRef.current });
  }

  function triggerFieldGlow(keys: Iterable<string>) {
    setGlowFields(new Set(keys));
    if (glowTimerRef.current) {
      window.clearTimeout(glowTimerRef.current);
    }
    glowTimerRef.current = window.setTimeout(() => {
      setGlowFields(new Set());
    }, 2300);
  }

  const runVillageLookup = useCallback(
    async (rawQuery: string, signal?: AbortSignal) => {
      const trimmed = rawQuery.trim();
      if (trimmed.length < 2) {
        setVillageResults([]);
        setVillageNote(null);
        return;
      }

      setVillageNote(null);
      setIsSearchingVillage(true);
      try {
        if (isOffline) {
          const offlineHits = searchOfflineVillages(trimmed, 8);
          setVillageResults(offlineHits);
          setVillageNote(
            offlineHits.length > 0
              ? messages.check.villageOfflineFallbackNote
              : messages.check.villageNoMatch,
          );
          return;
        }

        const results = await searchGnDivisions(
          trimmed,
          deedDistrict.trim() || null,
          8,
          signal,
        );
        if (results.length > 0) {
          setVillageResults(results);
          setVillageNote(null);
        } else {
          const offlineHits = searchOfflineVillages(trimmed, 8);
          setVillageResults(offlineHits);
          setVillageNote(
            offlineHits.length > 0 ? null : messages.check.villageNoMatch,
          );
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        const offlineHits = searchOfflineVillages(trimmed, 8);
        setVillageResults(offlineHits);
        setVillageNote(
          offlineHits.length > 0
            ? messages.check.villageOfflineFallbackNote
            : messages.check.villageNoMatch,
        );
      } finally {
        setIsSearchingVillage(false);
      }
    },
    [deedDistrict, isOffline, messages.check.villageNoMatch, messages.check.villageOfflineFallbackNote],
  );

  useEffect(() => {
    const trimmed = villageQuery.trim();
    if (trimmed.length < 2) {
      setVillageResults([]);
      setVillageNote(null);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void runVillageLookup(trimmed, controller.signal);
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [villageQuery, runVillageLookup]);

  const handleMapGeometryChange = useCallback(
    (
      nextGeom: GeoJsonGeometry | null,
      estimatedAreaHa?: number | null,
      source?: "pin" | "draw",
      vertexCount?: number,
    ) => {
      setMapError(null);
      setGeometry(nextGeom);
      if (!nextGeom) {
        setActiveWay(null);
        setGpsAccuracyMeters(null);
        return;
      }

      if (nextGeom.type === "Point") {
        const [lon, lat] = nextGeom.coordinates;
        setLonInput(lon.toFixed(6));
        setLatInput(lat.toFixed(6));
        if (source === "pin") {
          setActiveWay("pin");
          setGpsAccuracyMeters(null);
          setPlotHowText("Pin on the map");
          if (typeof window !== "undefined" && window.innerWidth <= 760) {
            triggerMapFocus(lat, lon, 15);
          }
        }
        void loadReservesForCoord(lat, lon);
      } else {
        const center = getGeometryCenter(nextGeom);
        setLonInput(center.lon.toFixed(6));
        setLatInput(center.lat.toFixed(6));
        setGpsAccuracyMeters(null);
        if (estimatedAreaHa !== null && estimatedAreaHa !== undefined) {
          setAreaInput(estimatedAreaHa.toFixed(2));
        }
        if (source === "draw") {
          setActiveWay("draw");
          setPlotHowText(
            vertexCount
              ? `Drawn on the map · ${vertexCount} corners`
              : "Drawn on the map",
          );
          if (typeof window !== "undefined" && window.innerWidth <= 760) {
            setWzSnap(1);
          }
        }
        void loadReservesForCoord(center.lat, center.lon);
      }
    },
    [loadReservesForCoord, setWzSnap],
  );

  function goStep(next: WizardStep) {
    setWizardStep(next);
    if (wizardBodyRef.current) {
      wizardBodyRef.current.scrollTop = 0;
    }
    if (typeof window !== "undefined" && window.innerWidth <= 760) {
      wzSheet.set(next !== 1 ? 2 : 1);
    }
  }

  function scrollNoticeIntoView() {
    if (typeof window === "undefined") return;
    window.requestAnimationFrame(() => {
      (mapNoticeRef.current ?? villageFallbackRef.current)?.scrollIntoView({
        behavior: "smooth",
        block: "nearest",
      });
    });
  }

  async function captureGpsForPlot(targetAccuracyM = 20) {
    setMapError(null);
    setMapNotice(null);
    mapHandleRef.current?.cancelDraw();

    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setMapNotice(messages.check.gpsUnavailable);
      setVillageOpen(true);
      showToast(messages.check.gpsFailedToast, "warning");
      scrollNoticeIntoView();
      throw new Error(messages.check.gpsUnavailable);
    }

    setIsLocatingGps(true);
    try {
      const reading = await captureBestGpsReading(targetAccuracyM, 15000);
      const pointGeom = buildPointGeometry(reading.lon, reading.lat);
      setGeometry(pointGeom);
      setActiveWay("gps");
      setGpsAccuracyMeters(reading.accuracy_m);
      setPlotHowText(`My location · accurate to about ${reading.accuracy_m} m`);
      setLatInput(reading.lat.toFixed(6));
      setLonInput(reading.lon.toFixed(6));
      triggerMapFocus(reading.lat, reading.lon, 16);
      void loadReservesForCoord(reading.lat, reading.lon);
      showToast(
        `Location found · accurate to about ${reading.accuracy_m} m`,
        "check-circle",
      );
      screenContextRef.current = {
        ...screenContextRef.current,
        geometry: pointGeom,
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
    } catch (err) {
      setMapNotice(messages.check.gpsDenied);
      setVillageOpen(true);
      showToast(messages.check.gpsFailedToast, "warning");
      scrollNoticeIntoView();
      throw err instanceof Error ? err : new Error(messages.check.gpsDenied);
    } finally {
      setIsLocatingGps(false);
    }
  }

  function handleUseGps() {
    void captureGpsForPlot(20).catch(() => {
      // Notice and village fallback already surfaced in captureGpsForPlot.
    });
  }

  function handleStartPolygonDraw() {
    setMapError(null);
    setMapNotice(null);
    setActiveWay("draw");
    setGpsAccuracyMeters(null);
    mapHandleRef.current?.startDraw();
    if (typeof window !== "undefined" && window.innerWidth <= 760) {
      wzSheet.set(0);
    }
  }

  function handleConfirmProposedPin(pin: AtlasProposedPin) {
    const geom = buildPointGeometry(pin.lon, pin.lat);
    setGeometry(geom);
    setActiveWay("pin");
    setGpsAccuracyMeters(null);
    setPlotHowText("Confirmed from photo");
    setLatInput(pin.lat.toFixed(6));
    setLonInput(pin.lon.toFixed(6));
    setProposedPin(null);
    triggerMapFocus(pin.lat, pin.lon, 15);
    void loadReservesForCoord(pin.lat, pin.lon);
    showToast("Photo location confirmed", "check-circle");
  }

  function stopWalkVoiceListener() {
    if (walkRecRef.current) {
      try {
        walkRecRef.current.abort();
      } catch {
        // Ignore stop errors.
      }
      walkRecRef.current = null;
    }
    setWalkVoiceActive(false);
  }

  async function handleAddWalkCorner() {
    if (walkBusy) return;
    setWalkBusy(true);
    setMapError(null);
    try {
      const reading = await captureBestGpsReading(20, 15000);
      setWalkCorners((prev) => [...prev, [reading.lat, reading.lon]]);
      triggerMapFocus(reading.lat, reading.lon, 17);
      showToast(
        `Corner recorded (about ${reading.accuracy_m} m)`,
        "check-circle",
      );
    } catch (err) {
      setMapError(err instanceof Error ? err.message : messages.check.gpsDenied);
    } finally {
      setWalkBusy(false);
    }
  }

  function toggleWalkVoiceListener() {
    if (walkVoiceActive) {
      stopWalkVoiceListener();
      return;
    }
    if (typeof window === "undefined") return;
    const win = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        continuous: boolean;
        interimResults: boolean;
        onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript?: string }>> }) => void) | null;
        onerror: (() => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
        abort: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        continuous: boolean;
        interimResults: boolean;
        onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript?: string }>> }) => void) | null;
        onerror: (() => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
        abort: () => void;
      };
    };
    const Ctor = win.SpeechRecognition ?? win.webkitSpeechRecognition;
    if (!Ctor) {
      showToast("Voice corner trigger is not supported in this browser.", "info");
      return;
    }
    try {
      const rec = new Ctor();
      rec.lang = getSpeechRecognitionLang(lang);
      rec.continuous = true;
      rec.interimResults = false;
      rec.onresult = (ev) => {
        const last = ev.results[ev.results.length - 1];
        const spoken = String(last?.[0]?.transcript || "").toLowerCase();
        if (
          spoken.includes("next") ||
          spoken.includes("corner") ||
          spoken.includes("add") ||
          spoken.includes("ඊළඟ") ||
          spoken.includes("அடுத்த")
        ) {
          void handleAddWalkCorner();
        }
      };
      rec.onerror = () => {
        setWalkVoiceActive(false);
      };
      rec.onend = () => {
        setWalkVoiceActive(false);
      };
      walkRecRef.current = rec;
      rec.start();
      setWalkVoiceActive(true);
    } catch {
      setWalkVoiceActive(false);
    }
  }

  async function handleFinishBoundaryWalk() {
    if (walkCorners.length < 3 || walkBusy) return;
    setWalkBusy(true);
    stopWalkVoiceListener();
    const ringLonLat = walkCorners.map(([lat, lon]) => [lon, lat]);
    const rawPoly = buildPolygonGeometry([ringLonLat]);
    try {
      let finalGeom: GeoJsonGeometry = rawPoly;
      let areaHa = estimatePolygonAreaHa(rawPoly);
      if (!isOffline) {
        try {
          const validated = await validatePlotGeometry(rawPoly);
          if (!validated.valid) {
            const errMsg =
              validated.errors?.map((e) => e.message).join(" ").trim() ||
              messages.check.mapParseError;
            setMapError(errMsg);
            showToast(errMsg, "warning");
            return;
          }
          if (validated.normalized_geometry) {
            finalGeom = validated.normalized_geometry;
          }
          if (validated.area_ha !== null && validated.area_ha > 0) {
            areaHa = validated.area_ha;
          }
        } catch (err) {
          if (err instanceof ApiError) {
            setMapError(err.detail);
            showToast(err.detail, "warning");
            return;
          }
          // Fallback to client geodesic estimate only when unreachable/offline.
        }
      }
      setGeometry(finalGeom);
      setActiveWay("draw");
      setGpsAccuracyMeters(null);
      if (areaHa !== null) {
        setAreaInput(areaHa.toFixed(2));
      }
      setPlotHowText(`GPS boundary walk (${walkCorners.length} corners)`);
      const center = getGeometryCenter(finalGeom);
      setLatInput(center.lat.toFixed(6));
      setLonInput(center.lon.toFixed(6));
      void loadReservesForCoord(center.lat, center.lon);
      setWalkMode(false);
      setWalkCorners([]);
      showToast(
        areaHa !== null
          ? `Polygon closed: ${areaHa.toFixed(2)} ha`
          : "Polygon closed",
        "check-circle",
      );
    } finally {
      setWalkBusy(false);
    }
  }

  function handleCancelBoundaryWalk() {
    stopWalkVoiceListener();
    setWalkMode(false);
    setWalkCorners([]);
  }

  function handleClearMap() {
    setMapError(null);
    setMapNotice(null);
    setGeometry(null);
    setActiveWay(null);
    setGpsAccuracyMeters(null);
    setLatInput("");
    setLonInput("");
    mapHandleRef.current?.clearPlot();
  }

  function handleSetPinFromInputs() {
    setMapError(null);
    setMapNotice(null);
    const lat = Number.parseFloat(latInput);
    const lon = Number.parseFloat(lonInput);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
      setMapError(messages.check.invalidLat);
      return;
    }
    if (!Number.isFinite(lon) || lon < -180 || lon > 180) {
      setMapError(messages.check.invalidLon);
      return;
    }
    const nextGeom = buildPointGeometry(lon, lat);
    setGeometry(nextGeom);
    setActiveWay("pin");
    setGpsAccuracyMeters(null);
    setPlotHowText("From coordinates");
    setLatInput(roundCoord6(lat).toFixed(6));
    setLonInput(roundCoord6(lon).toFixed(6));
    triggerMapFocus(lat, lon, 15);
    void loadReservesForCoord(lat, lon);
  }

  async function handleMapFileUpload(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setMapError(null);
    setMapNotice(null);
    mapHandleRef.current?.cancelDraw();

    try {
      const parsed = await parseUploadedMapFile(file);
      setGeometry(parsed.geometry);
      setActiveWay("file");
      setGpsAccuracyMeters(null);
      setPlotHowText("From your map file");
      setLatInput(parsed.center.lat.toFixed(6));
      setLonInput(parsed.center.lon.toFixed(6));
      if (parsed.declaredAreaHa !== null) {
        setAreaInput(parsed.declaredAreaHa.toFixed(2));
      } else if (parsed.geometry.type !== "Point") {
        const est = estimatePolygonAreaHa(parsed.geometry);
        if (est !== null) setAreaInput(est.toFixed(2));
      }
      if (parsed.geometry.type === "Point") {
        triggerMapFocus(parsed.center.lat, parsed.center.lon, 15);
      }
      void loadReservesForCoord(parsed.center.lat, parsed.center.lon);
      showToast(`Loaded boundary from ${file.name}`, "check-circle");
    } catch (err) {
      setMapError(err instanceof Error ? err.message : messages.check.mapParseError);
    } finally {
      event.target.value = "";
    }
  }

  function handleSelectVillageCentroid(item: GnCentroid) {
    triggerMapFocus(item.center_lat, item.center_lon, 14);
    void loadReservesForCoord(item.center_lat, item.center_lon);
    setMapNotice(
      interpolate(messages.check.villageCenteredNotice, {
        gn: item.gn_division,
        district: item.district,
      }),
    );
    showToast(`Showing ${item.gn_division}. Now mark your land.`, "info");
    if (!deedDistrict.trim()) setDeedDistrict(item.district);
    if (!deedGn.trim()) setDeedGn(item.gn_division);
  }

  function updatePaperField(
    key: string,
    value: string,
    setter: (next: string) => void,
  ) {
    setter(value);
    setFilledFields((prev) => {
      if (!prev.has(key)) return prev;
      const next = new Set(prev);
      next.delete(key);
      latestPaperStateRef.current.filledFields = next;
      return next;
    });
    setLowConfFields((prev) => {
      if (!prev.has(key)) return prev;
      const next = new Set(prev);
      next.delete(key);
      latestPaperStateRef.current.lowConfFields = next;
      return next;
    });
    setDiscrepancyFields((prev) => {
      if (!prev.has(key)) return prev;
      const next = new Set(prev);
      next.delete(key);
      latestPaperStateRef.current.discrepancyFields = next;
      return next;
    });
  }

  function handleIntakeComplete(
    intake: DocumentIntakeResult,
    extraFilled?: Set<string>,
  ) {
    const cur = latestPaperStateRef.current;
    const nextFilled = new Set<string>(cur.filledFields);
    if (extraFilled) {
      extraFilled.forEach((key) => nextFilled.add(key));
    }
    const newlyAnimated = new Set<string>();
    const fields = intake.fields;

    const shouldApplyField = (
      key: string,
      currentVal: string,
      incomingNeedsReview: boolean,
    ): boolean => {
      if (!currentVal.trim()) return true;
      if (!cur.filledFields.has(key)) return false;
      return cur.lowConfFields.has(key) && !incomingNeedsReview;
    };

    let nextOwnerName = cur.ownerName;
    if (hasNonEmptyFieldValue(fields.owner_name?.value)) {
      const val = String(fields.owner_name.value).trim();
      if (shouldApplyField("owner_name", nextOwnerName, Boolean(fields.owner_name.needs_review))) {
        nextOwnerName = val;
        setOwnerName(val);
        nextFilled.add("owner_name");
        newlyAnimated.add("owner_name");
      }
    }

    let nextAcres = cur.acresInput;
    if (hasNonEmptyFieldValue(fields.acres?.value)) {
      const val = String(fields.acres.value).trim();
      if (shouldApplyField("acres", nextAcres, Boolean(fields.acres.needs_review))) {
        nextAcres = val;
        setAcresInput(val);
        nextFilled.add("acres");
        newlyAnimated.add("acres");
      }
    }

    let nextRoods = cur.roodsInput;
    if (hasNonEmptyFieldValue(fields.roods?.value)) {
      const val = String(fields.roods.value).trim();
      if (shouldApplyField("roods", nextRoods, Boolean(fields.roods.needs_review))) {
        nextRoods = val;
        setRoodsInput(val);
        nextFilled.add("roods");
        newlyAnimated.add("roods");
      }
    }

    let nextPerches = cur.perchesInput;
    if (hasNonEmptyFieldValue(fields.perches?.value)) {
      const val = String(fields.perches.value).trim();
      if (shouldApplyField("perches", nextPerches, Boolean(fields.perches.needs_review))) {
        nextPerches = val;
        setPerchesInput(val);
        nextFilled.add("perches");
        newlyAnimated.add("perches");
      }
    }

    let nextDistrict = cur.deedDistrict;
    if (hasNonEmptyFieldValue(fields.district?.value)) {
      const val = String(fields.district.value).trim();
      if (shouldApplyField("district", nextDistrict, Boolean(fields.district.needs_review))) {
        nextDistrict = val;
        setDeedDistrict(val);
        nextFilled.add("district");
        newlyAnimated.add("district");
      }
    }

    let nextGn = cur.deedGn;
    if (hasNonEmptyFieldValue(fields.gn_division?.value)) {
      const val = String(fields.gn_division.value).trim();
      if (shouldApplyField("gn_division", nextGn, Boolean(fields.gn_division.needs_review))) {
        nextGn = val;
        setDeedGn(val);
        nextFilled.add("gn_division");
        newlyAnimated.add("gn_division");
      }
    }

    let nextPermit = cur.permitCode;
    if (hasNonEmptyFieldValue(fields.permit_number?.value)) {
      const rawPermit = String(fields.permit_number.value).trim();
      const normalizedPermit = normalizeRddPermitCode(rawPermit);
      const currentValid = isValidRddPermitCode(nextPermit);
      if (normalizedPermit) {
        if (
          !currentValid ||
          shouldApplyField("permit_number", nextPermit, Boolean(fields.permit_number.needs_review))
        ) {
          nextPermit = normalizedPermit;
          setPermitCode(normalizedPermit);
          nextFilled.add("permit_number");
          newlyAnimated.add("permit_number");
        }
      } else if (!nextPermit.trim()) {
        nextPermit = rawPermit;
        setPermitCode(rawPermit);
        nextFilled.add("permit_number");
        newlyAnimated.add("permit_number");
      }
    }

    let nextRddRef = cur.rddReferenceId;
    if (hasNonEmptyFieldValue(fields.rdd_reference_id?.value)) {
      const val = String(fields.rdd_reference_id.value).trim();
      if (
        shouldApplyField(
          "rdd_reference_id",
          nextRddRef,
          Boolean(fields.rdd_reference_id.needs_review),
        )
      ) {
        nextRddRef = val;
        setRddReferenceId(val);
        nextFilled.add("rdd_reference_id");
        newlyAnimated.add("rdd_reference_id");
      }
    }

    const hasValidPermit = isValidRddPermitCode(nextPermit);
    const hasDeedDetails = Boolean(
      (parseOptionalNumber(nextAcres) ?? 0) > 0 ||
        (parseOptionalNumber(nextRoods) ?? 0) > 0 ||
        (parseOptionalNumber(nextPerches) ?? 0) > 0 ||
        (intake.deed_area_ha !== null && intake.deed_area_ha > 0) ||
        hasNonEmptyFieldValue(intake.deed_arp_formatted) ||
        (nextOwnerName.trim() && (nextDistrict.trim() || nextGn.trim())),
    );
    let nextTier: LegalityTier = cur.legalityTier;
    if (hasDeedDetails && hasValidPermit) {
      nextTier = 1;
    } else if (cur.filledFields.size === 0) {
      nextTier = intake.legality_tier;
    } else if (!intake.degraded) {
      const minTier = Math.min(cur.legalityTier, intake.legality_tier);
      if (minTier === 1 && hasValidPermit) {
        nextTier = 1;
      } else if (minTier <= 2 || hasDeedDetails || hasValidPermit) {
        nextTier = 2;
      } else {
        nextTier = 3;
      }
    }
    setLegalityTier(nextTier);

    setFilledFields(nextFilled);
    const nextDiscrepancies = new Set(cur.discrepancyFields);
    const nextLow = new Set(cur.lowConfFields);
    if (!intake.degraded) {
      if (intake.cross_check_status === "discrepancy") {
        for (const key of intake.cross_check_mismatches ?? []) {
          if (key && key.trim()) nextDiscrepancies.add(key.trim());
        }
      }
      const incomingLow = new Set(intake.low_confidence_fields);
      for (const [key, item] of Object.entries(fields)) {
        if (
          item &&
          hasNonEmptyFieldValue(item.value) &&
          !item.needs_review &&
          !incomingLow.has(key) &&
          !nextDiscrepancies.has(key)
        ) {
          if (
            key === "permit_number" &&
            !isValidRddPermitCode(String(item.value))
          ) {
            continue;
          }
          nextLow.delete(key);
        }
      }
      for (const key of incomingLow) {
        nextLow.add(key);
      }
      for (const key of nextDiscrepancies) {
        nextLow.add(key);
      }
      setDiscrepancyFields(nextDiscrepancies);
      setLowConfFields(nextLow);
    }

    latestPaperStateRef.current = {
      ownerName: nextOwnerName,
      acresInput: nextAcres,
      roodsInput: nextRoods,
      perchesInput: nextPerches,
      deedDistrict: nextDistrict,
      deedGn: nextGn,
      permitCode: nextPermit,
      rddReferenceId: nextRddRef,
      legalityTier: nextTier,
      filledFields: nextFilled,
      lowConfFields: nextLow,
      discrepancyFields: nextDiscrepancies,
    };

    if (newlyAnimated.size > 0) {
      triggerFieldGlow(newlyAnimated);
    }

    if (intake.gn_centroid) {
      triggerMapFocus(
        intake.gn_centroid.center_lat,
        intake.gn_centroid.center_lon,
        14,
      );
      void loadReservesForCoord(
        intake.gn_centroid.center_lat,
        intake.gn_centroid.center_lon,
      );
      setMapNotice(
        interpolate(messages.check.centroidNotice, {
          gn: intake.gn_centroid.gn_division,
          district: intake.gn_centroid.district,
        }),
      );
    }
  }

  function handleAtlasUiActions(actions: AtlasUiAction[]) {
    const mergedFilled = new Set(filledFields);
    const newlyAnimated = new Set<string>();
    let filledAny = false;

    for (const action of actions) {
      if (action.type === "FILL_FORM") {
        const fields = action.payload.fields as Record<string, unknown> | undefined;
        if (fields && typeof fields === "object") {
          const nextFilled = new Set(mergedFilled);
          if (typeof fields.owner_name === "string" && fields.owner_name.trim()) {
            setOwnerName(fields.owner_name.trim());
            nextFilled.add("owner_name");
            newlyAnimated.add("owner_name");
            filledAny = true;
          }
          if (fields.acres !== undefined && fields.acres !== null) {
            setAcresInput(String(fields.acres));
            nextFilled.add("acres");
            newlyAnimated.add("acres");
            filledAny = true;
          }
          if (fields.roods !== undefined && fields.roods !== null) {
            setRoodsInput(String(fields.roods));
            nextFilled.add("roods");
            newlyAnimated.add("roods");
            filledAny = true;
          }
          if (fields.perches !== undefined && fields.perches !== null) {
            setPerchesInput(String(fields.perches));
            nextFilled.add("perches");
            newlyAnimated.add("perches");
            filledAny = true;
          }
          if (typeof fields.district === "string" && fields.district.trim()) {
            setDeedDistrict(fields.district.trim());
            nextFilled.add("district");
            newlyAnimated.add("district");
            filledAny = true;
          }
          if (typeof fields.gn_division === "string" && fields.gn_division.trim()) {
            setDeedGn(fields.gn_division.trim());
            nextFilled.add("gn_division");
            newlyAnimated.add("gn_division");
            filledAny = true;
          }
          if (
            typeof fields.permit_number === "string" &&
            fields.permit_number.trim()
          ) {
            setPermitCode(fields.permit_number.trim());
            nextFilled.add("permit_number");
            newlyAnimated.add("permit_number");
            filledAny = true;
          }
          if (
            typeof fields.rdd_reference_id === "string" &&
            fields.rdd_reference_id.trim()
          ) {
            setRddReferenceId(fields.rdd_reference_id.trim());
            nextFilled.add("rdd_reference_id");
            newlyAnimated.add("rdd_reference_id");
            filledAny = true;
          }
          if (
            fields.declared_area_ha !== undefined &&
            fields.declared_area_ha !== null &&
            Number.isFinite(Number(fields.declared_area_ha))
          ) {
            setAreaInput(Number(fields.declared_area_ha).toFixed(2));
            nextFilled.add("declared_area_ha");
            newlyAnimated.add("declared_area_ha");
            filledAny = true;
          } else if (
            fields.deed_area_ha !== undefined &&
            fields.deed_area_ha !== null &&
            Number.isFinite(Number(fields.deed_area_ha))
          ) {
            setAreaInput(Number(fields.deed_area_ha).toFixed(2));
            filledAny = true;
          }
          if (
            fields.legality_tier === 1 ||
            fields.legality_tier === 2 ||
            fields.legality_tier === 3
          ) {
            setLegalityTier(fields.legality_tier);
            filledAny = true;
          }
          nextFilled.forEach((key) => mergedFilled.add(key));
          setFilledFields(nextFilled);
        }
        const rawLowConf = action.payload.low_confidence_fields;
        if (Array.isArray(rawLowConf)) {
          setLowConfFields(
            filledAny ? new Set(rawLowConf.map(String)) : new Set(),
          );
        }
      } else if (action.type === "CENTER_MAP") {
        const centerLat = Number(action.payload.center_lat);
        const centerLon = Number(action.payload.center_lon);
        const gnName =
          typeof action.payload.gn_division === "string"
            ? action.payload.gn_division
            : "";
        const distName =
          typeof action.payload.district === "string"
            ? action.payload.district
            : "";
        if (Number.isFinite(centerLat) && Number.isFinite(centerLon)) {
          triggerMapFocus(centerLat, centerLon, Number(action.payload.zoom) || 14);
          void loadReservesForCoord(centerLat, centerLon);
          if (gnName && distName) {
            setMapNotice(
              interpolate(messages.check.centroidNotice, {
                gn: gnName,
                district: distName,
              }),
            );
            if (!deedDistrict.trim()) setDeedDistrict(distName);
            if (!deedGn.trim()) setDeedGn(gnName);
          }
        }
      } else if (action.type === "GO_TO_STEP") {
        const stepNum = Number(action.payload.step);
        if (stepNum === 1 || stepNum === 2 || stepNum === 3) {
          goStep(stepNum);
        }
      } else if (action.type === "CAPTURE_GPS") {
        const targetAcc = Number(action.payload.accuracy_needed_m) || 20;
        void captureGpsForPlot(targetAcc).catch(() => {});
      } else if (action.type === "RUN_AUDIT") {
        if (action.payload.verdict) {
          goStep(3);
        } else {
          void handleRunCheck();
        }
      } else if (action.type === "SHOW_FIX_CARD") {
        if (auditResult) {
          goStep(3);
        } else {
          goStep(2);
        }
      } else if (action.type === "SAVE_FOR_LATER") {
        void handleSaveForLater();
      } else if (action.type === "OPEN_SAVED_DRAFTS") {
        setSavedOpen(true);
      } else if (action.type === "SYNC_DRAFTS") {
        setSavedOpen(true);
        void handleSyncSavedDrafts();
      } else if (action.type === "CLEAR_DRAFTS") {
        void handleClearAllSavedDrafts();
      } else if (action.type === "LOAD_DRAFT") {
        const ref = String(action.payload.draft_ref || "latest");
        const target =
          ref === "latest"
            ? drafts[0]
            : drafts.find((d) => d.draft_id === ref) ?? drafts[0];
        if (target) {
          handleLoadDraftIntoForm(target);
          setSavedOpen(false);
        }
      } else if (action.type === "CLEAR_MAP") {
        handleClearMap();
      } else if (action.type === "RESET_PAPERS") {
        handleResetPaperFields();
      } else if (action.type === "CHECK_ANOTHER_PLOT") {
        handleCheckAnother();
      } else if (action.type === "PROPOSE_PIN") {
        const pLat = Number(action.payload.lat);
        const pLon = Number(action.payload.lon);
        if (Number.isFinite(pLat) && Number.isFinite(pLon)) {
          setProposedPin({
            lat: roundCoord6(pLat),
            lon: roundCoord6(pLon),
            source: String(action.payload.source || "exif"),
            source_file:
              typeof action.payload.source_file === "string"
                ? action.payload.source_file
                : null,
            label: String(action.payload.label || "From your photo, please confirm"),
            confirmed: false,
          });
          triggerMapFocus(pLat, pLon, 15);
          void loadReservesForCoord(pLat, pLon);
        }
      } else if (action.type === "START_GPS_WALK") {
        goStep(1);
        setWalkCorners([]);
        setWalkMode(true);
        setAssistantOpen(false);
        if (typeof window !== "undefined" && window.innerWidth <= 760) {
          wzSheet.set(0);
        }
      }
    }

    if (newlyAnimated.size > 0) {
      triggerFieldGlow(newlyAnimated);
    }
    const explicitlyStepping = actions.some(
      (a) =>
        a.type === "GO_TO_STEP" ||
        a.type === "RUN_AUDIT" ||
        a.type === "CHECK_ANOTHER_PLOT",
    );
    if (!explicitlyStepping && filledAny && wizardStep === 1 && geometry) {
      goStep(2);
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
    setDiscrepancyFields(new Set());
    setGlowFields(new Set());
    setPendingOfflinePhoto(null);
    latestPaperStateRef.current = {
      ownerName: "",
      acresInput: "",
      roodsInput: "",
      perchesInput: "",
      deedDistrict: "",
      deedGn: "",
      permitCode: "",
      rddReferenceId: "",
      legalityTier: latestPaperStateRef.current.legalityTier,
      filledFields: new Set<string>(),
      lowConfFields: new Set<string>(),
      discrepancyFields: new Set<string>(),
    };
    deedUploadRef.current?.reset();
  }

  async function handleSaveForLater() {
    setQueueStatusMessage(null);
    setQueueStatusError(null);
    if (!geometry) {
      setAuditError(messages.check.missingGeom);
      return;
    }

    setIsSavingOffline(true);
    try {
      await saveOfflineDraft({
        geometry_geojson: geometry,
        declared_area_ha: parseOptionalNumber(areaInput),
        deed_blob_compressed: pendingOfflinePhoto?.blob ?? null,
        deed_file_name: pendingOfflinePhoto?.fileName ?? null,
        legality_tier: legalityTier,
        owner_name: ownerName,
        acres: parseOptionalNumber(acresInput),
        roods: parseOptionalNumber(roodsInput),
        perches: parseOptionalNumber(perchesInput),
        permit_code: permitCode,
        rdd_reference_id: rddReferenceId,
        district: deedDistrict,
        gn_division: deedGn,
        language: lang,
      });
      setPendingOfflinePhoto(null);
      const updated = await listOfflineDrafts();
      setDrafts(updated);
      showToast("Saved on this phone. Works without internet.", "check-circle");
      setSavedOpen(true);
    } catch (err) {
      setQueueStatusError(
        err instanceof Error ? err.message : "Could not save offline plot draft.",
      );
    } finally {
      setIsSavingOffline(false);
    }
  }

  async function handleSyncSavedDrafts() {
    if (isSyncingRef.current) return;
    isSyncingRef.current = true;
    setIsSyncingOffline(true);
    setQueueStatusMessage(null);
    setQueueStatusError(null);

    try {
      const summary = await syncOfflineDrafts({
        onDraftProgress: () => {
          void listOfflineDrafts().then(setDrafts);
        },
      });
      setDrafts(summary.drafts);

      if (summary.attempted > 0) {
        setQueueStatusMessage(
          interpolate(messages.check.offlineSyncSummary, {
            succeeded: summary.succeeded,
            attempted: summary.attempted,
          }),
        );
      }
      if (summary.failed > 0) {
        setQueueStatusError(
          interpolate(messages.check.offlineSyncFailedOne, {
            failed: summary.failed,
          }),
        );
      }

      const firstSynced = summary.drafts.find(
        (d) => d.synced && d.last_audit_result,
      );
      if (firstSynced?.last_audit_result) {
        setAuditResult(firstSynced.last_audit_result);
      }
    } catch (err) {
      setQueueStatusError(
        err instanceof Error ? err.message : messages.check.auditErrorGeneric,
      );
    } finally {
      isSyncingRef.current = false;
      setIsSyncingOffline(false);
    }
  }

  async function handleClearAllSavedDrafts() {
    setQueueStatusMessage(null);
    setQueueStatusError(null);
    try {
      await clearAllOfflineDrafts();
      setPendingOfflinePhoto(null);
      setDrafts([]);
      showToast("Saved plots deleted from this phone", "check-circle");
    } catch (err) {
      setQueueStatusError(
        err instanceof Error
          ? err.message
          : "Could not delete saved drafts from this phone.",
      );
    }
  }

  async function handleRemoveSingleDraft(draftId: string) {
    setQueueStatusMessage(null);
    setQueueStatusError(null);
    try {
      await deleteOfflineDraft(draftId);
      const updated = await listOfflineDrafts();
      setDrafts(updated);
    } catch (err) {
      setQueueStatusError(
        err instanceof Error ? err.message : "Could not remove saved draft.",
      );
    }
  }

  function handleLoadDraftIntoForm(draft: OfflineDraftRecord) {
    setGeometry(draft.geometry_geojson);
    const center = getGeometryCenter(draft.geometry_geojson);
    setLatInput(center.lat.toFixed(6));
    setLonInput(center.lon.toFixed(6));
    setAreaInput(
      draft.declared_area_ha !== null ? draft.declared_area_ha.toFixed(2) : "",
    );
    setPlotHowText("Loaded from saved draft");
    setActiveWay(draft.geometry_geojson.type === "Point" ? "pin" : "draw");
    triggerMapFocus(center.lat, center.lon, 15);
    void loadReservesForCoord(center.lat, center.lon);

    setLegalityTier(draft.legality_tier);
    setOwnerName(draft.owner_name);
    setAcresInput(draft.acres !== null ? String(draft.acres) : "");
    setRoodsInput(draft.roods !== null ? String(draft.roods) : "");
    setPerchesInput(draft.perches !== null ? String(draft.perches) : "");
    setDeedDistrict(draft.district);
    setDeedGn(draft.gn_division);
    setPermitCode(draft.permit_code);
    setRddReferenceId(draft.rdd_reference_id);
    if (draft.last_audit_result) {
      setAuditResult(draft.last_audit_result);
      goStep(3);
    } else {
      goStep(2);
    }
  }

  function handleViewDraftResult(
    result: PlotAuditResult,
    draft: OfflineDraftRecord,
  ) {
    handleLoadDraftIntoForm(draft);
    setAuditResult(result);
    goStep(3);
  }

  async function handleRunCheck() {
    setAuditError(null);
    if (!geometry) {
      setAuditError(messages.check.missingGeom);
      return;
    }

    const parsedArea = parseOptionalNumber(areaInput);
    const acres = parseOptionalNumber(acresInput);
    const roods = parseOptionalNumber(roodsInput);
    const perches = parseOptionalNumber(perchesInput);

    setCheckActiveStep(0);
    setCheckCompletedCount(0);
    goStep("check");
    mapHandleRef.current?.flyToPlot();

    try {
      const result = await auditPlotStream(
        {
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
          language: lang,
          include_ai_explanation: true,
        },
        {
          onTrace: (step: TraceStep) => {
            const idx = mapTraceStepToCheckIndex(step.step_id);
            setCheckCompletedCount(Math.min(4, idx));
            setCheckActiveStep(Math.min(4, idx));
          },
        },
      );

      setCheckCompletedCount(5);
      setCheckActiveStep(5);
      setAuditResult(result);
      setPendingOfflinePhoto(null);
      goStep(3);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 429 || /budget|limit|quota/i.test(err.detail)) {
          setQuotaNotice(true);
        }
        setAuditError(err.detail);
      } else if (err instanceof Error) {
        setAuditError(err.message);
      } else {
        setAuditError(messages.check.auditErrorGeneric);
      }
      goStep(2);
    }
  }

  function handleCheckAnother() {
    handleClearMap();
    handleResetPaperFields();
    setAuditResult(null);
    setAuditError(null);
    goStep(1);
  }

  function openAtlasVoice() {
    setAssistantOpen(true);
    setVoiceTriggerSeq((prev) => prev + 1);
  }

  function openDeedSnap() {
    if (geometry) {
      goStep(2);
      window.setTimeout(() => {
        deedUploadRef.current?.openCamera();
      }, 220);
    } else {
      setAssistantOpen(true);
      showToast("Attach a deed photo here or mark your plot first", "info");
    }
  }

  const parsedArea = parseOptionalNumber(areaInput);
  const isPointPlot = geometry?.type === "Point";
  const areaTooLarge = Boolean(
    isPointPlot && parsedArea !== null && parsedArea > 4,
  );
  const areaInvalid = Boolean(
    isPointPlot && (parsedArea === null || parsedArea <= 0),
  );
  const canAdvanceStep1 = Boolean(geometry) && !areaTooLarge && !areaInvalid;

  const displayHa = useMemo(() => {
    if (!geometry) return "0.00";
    if (geometry.type === "Point") {
      return parsedArea !== null && parsedArea > 0 ? parsedArea.toFixed(2) : "0.00";
    }
    const est = estimatePolygonAreaHa(geometry);
    if (est !== null) return est.toFixed(2);
    return parsedArea !== null ? parsedArea.toFixed(2) : "0.00";
  }, [geometry, parsedArea]);

  const arpPreviewHa = useMemo(() => {
    const a = parseOptionalNumber(acresInput) ?? 0;
    const r = parseOptionalNumber(roodsInput) ?? 0;
    const p = parseOptionalNumber(perchesInput) ?? 0;
    if (a === 0 && r === 0 && p === 0) return null;
    return a * 0.404686 + r * 0.101171 + p * 0.002529;
  }, [acresInput, roodsInput, perchesInput]);

  function fieldInputClass(fieldName: string): string {
    const classes = ["input"];
    if (lowConfFields.has(fieldName)) {
      classes.push("low");
    } else if (filledFields.has(fieldName)) {
      classes.push("atlas-filled");
    }
    if (glowFields.has(fieldName)) {
      classes.push("glow");
    }
    return classes.join(" ");
  }

  function renderFillBadge(fieldName: string) {
    if (lowConfFields.has(fieldName)) {
      return (
        <span className="fill-badge low">
          <WarningCircle size={13} weight="fill" aria-hidden="true" />
          <span>Not sure. Please check.</span>
        </span>
      );
    }
    if (filledFields.has(fieldName)) {
      return (
        <span className="fill-badge">
          <Sparkle size={13} weight="fill" aria-hidden="true" />
          <span>
            {interpolate(messages.check.deedFilled, {
              assistant: BRAND.assistantName,
            })}
          </span>
        </span>
      );
    }
    return null;
  }

  const railMainItems: AppRailItem[] = [
    {
      id: "check",
      label: messages.nav.plotCheck,
      icon: <MapPinArea size={23} weight="light" aria-hidden="true" />,
      current: !savedOpen,
      onClick: () => setSavedOpen(false),
    },
    {
      id: "saved",
      label: messages.check.savedPlotsLabel,
      icon: <BookmarksSimple size={23} weight="light" aria-hidden="true" />,
      current: savedOpen,
      badge: drafts.length > 0 ? drafts.length : undefined,
      onClick: () => setSavedOpen((prev) => !prev),
    },
  ];

  const railLowerItems: AppRailItem[] = [
    {
      id: "watch",
      label: messages.nav.supplyWatch,
      icon: <Buildings size={23} weight="light" aria-hidden="true" />,
      href: "/watch",
    },
    {
      id: "how",
      label: messages.nav.howItWorks,
      icon: <BookOpenText size={23} weight="light" aria-hidden="true" />,
      href: "/how-it-works",
    },
  ];

  const assistantSuggestions: AssistantSuggestion[] = [
    {
      label: "Read my deed and fill the details",
      query: "How do I scan my deed and fill the form?",
      icon: <Camera size={20} weight="light" />,
    },
    {
      label: "What does the 4 hectare rule mean?",
      query: "What does the 4 hectare rule mean?",
      icon: <Ruler size={20} weight="light" />,
    },
    {
      label: "I have family land without a deed",
      query: "I have family land without a deed",
      icon: <UsersThree size={20} weight="light" />,
    },
  ];

  const stepWhyText =
    wizardStep === 1
      ? !geometry
        ? "Mark your land to continue."
        : areaTooLarge
          ? "Over 4 ha: please draw the corners."
          : areaInvalid
            ? "Enter a plot size above 0 ha."
            : ""
      : "";

  const centerCoords = useMemo(
    () => (geometry ? getGeometryCenter(geometry) : null),
    [geometry],
  );

  const screenContext = useMemo(
    () => ({
      route: "/check",
      step: wizardStep,
      geometry,
      geometry_type: geometry?.type ?? null,
      declared_area_ha: parsedArea,
      center: centerCoords,
      gps_accuracy_m: gpsAccuracyMeters,
      legality_tier: legalityTier,
      owner_name: ownerName || null,
      acres: parseOptionalNumber(acresInput),
      roods: parseOptionalNumber(roodsInput),
      perches: parseOptionalNumber(perchesInput),
      deed_district: deedDistrict || null,
      deed_gn: deedGn || null,
      permit_code: permitCode || null,
      rdd_reference_id: rddReferenceId || null,
      saved_drafts_count: drafts.length,
      latest_verdict: auditResult?.verdict.verdict ?? null,
      latest_rule_id: auditResult?.verdict.rule_id ?? null,
    }),
    [
      wizardStep,
      geometry,
      parsedArea,
      centerCoords,
      gpsAccuracyMeters,
      legalityTier,
      ownerName,
      acresInput,
      roodsInput,
      perchesInput,
      deedDistrict,
      deedGn,
      permitCode,
      rddReferenceId,
      drafts.length,
      auditResult,
    ],
  );
  screenContextRef.current = screenContext;

  const plotCheckActionRegistry: ClientActionRegistry = {
    CAPTURE_GPS: async (payload) => {
      const targetAcc = Number(payload.accuracy_needed_m) || 20;
      return captureGpsForPlot(targetAcc);
    },
  };

  const numericStep = wizardStep === "check" ? 2 : wizardStep;

  return (
    <>
      <PlotMap
        geometry={geometry}
        declaredAreaHa={parsedArea}
        gpsAccuracyMeters={gpsAccuracyMeters}
        walkCorners={walkMode ? walkCorners : []}
        reserves={reserves}
        showReserves={showReserves}
        focusTarget={focusTarget}
        allowClickPin={wizardStep === 1}
        onMapReady={(handle) => {
          mapHandleRef.current = handle;
        }}
        onDrawStateChange={setDrawState}
        onGeometryChange={handleMapGeometryChange}
        onDrawTooFewVertices={() => {
          showToast("Tap at least 3 corners", "warning");
        }}
      />

      <CheckingScanOverlay active={wizardStep === "check"} />

      {/* Phone top bar (<= 760px) */}
      <div className="mbar" aria-label="Top bar">
        <Link href="/" aria-label={`${BRAND.appName} home`} className="shrink-0">
          <LogoMark />
        </Link>
        <b className="mt">{messages.check.title}</b>
        <span className="flex-1" />
        <button
          type="button"
          className="icon-btn"
          id="mAtlas"
          aria-label={BRAND.assistantName}
          onClick={() => setAssistantOpen((prev) => !prev)}
        >
          <AssistantOrb size="sm" customPx={22} state={assistantOrbState} />
        </button>
        <button
          ref={mobileMenuBtnRef}
          type="button"
          className="icon-btn"
          id="mMenu"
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

      <PopoverMenu
        open={mobileMenuOpen}
        anchorRef={mobileMenuBtnRef}
        onClose={() => setMobileMenuOpen(false)}
        side="bottom-right"
        ariaLabel={messages.rail.mobileNav}
      >
        <Link href="/" role="menuitem" onClick={() => setMobileMenuOpen(false)}>
          <House size={18} weight="light" aria-hidden="true" />
          <span>{messages.common.home}</span>
        </Link>
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            setMobileMenuOpen(false);
            setSavedOpen(true);
          }}
        >
          <BookmarksSimple size={18} weight="light" aria-hidden="true" />
          <span>{messages.check.savedPlotsLabel}</span>
        </button>
        <Link href="/watch" role="menuitem" onClick={() => setMobileMenuOpen(false)}>
          <Buildings size={18} weight="light" aria-hidden="true" />
          <span>{messages.nav.supplyWatch}</span>
        </Link>
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            setMobileMenuOpen(false);
            setMobileLangMenuOpen(true);
          }}
        >
          <Translate size={18} weight="light" aria-hidden="true" />
          <span>{messages.common.language}</span>
        </button>
        <div className="divider my-1.5" />
        <Link href="/signin" role="menuitem" onClick={() => setMobileMenuOpen(false)}>
          <SignIn size={18} weight="light" aria-hidden="true" />
          <span>{messages.site.header.signIn}</span>
        </Link>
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

      {/* Left floating navigation rail */}
      <AppRail
        mainItems={railMainItems}
        lowerItems={railLowerItems}
        showLanguageItem
        showAssistantSlot
        assistantState={assistantOrbState}
        onOpenAssistant={() => setAssistantOpen((prev) => !prev)}
        signInHref="/signin"
        hideMobileTools
      />

      {/* Protected forests map layer toggle */}
      <button
        type="button"
        className="layer-pill"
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
        <span className="lp-dot" aria-hidden="true" />
        <TreeEvergreen size={16} weight="light" aria-hidden="true" />
        <span>{messages.common.protectedForestsLayer}</span>
      </button>

      {/* Right-edge floating map toolbar */}
      <div className="mtools" aria-label="Map tools">
        <div className="grp">
          <button
            type="button"
            disabled={isLocatingGps}
            aria-busy={isLocatingGps}
            onClick={() => {
              if (wizardStep !== 1) goStep(1);
              handleUseGps();
            }}
            aria-label={isLocatingGps ? messages.check.locatingGps : "Use my location"}
            title={isLocatingGps ? messages.check.locatingGps : "Use my location"}
          >
            <CrosshairSimple size={20} weight="light" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-pressed={drawState.pinMode}
            onClick={() => {
              if (wizardStep !== 1) goStep(1);
              mapHandleRef.current?.startPinMode();
              showToast("Tap your land on the map", "info");
            }}
            aria-label="Drop a pin"
            title="Drop a pin"
          >
            <MapPin size={20} weight="light" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-pressed={drawState.active}
            onClick={() => {
              if (wizardStep !== 1) goStep(1);
              handleStartPolygonDraw();
            }}
            aria-label="Draw land corners"
            title="Draw land corners"
          >
            <Polygon size={20} weight="light" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => {
              handleClearMap();
              setAuditResult(null);
              if (wizardStep !== 1) goStep(1);
            }}
            aria-label="Clear the map"
            title="Clear the map"
          >
            <Eraser size={20} weight="light" aria-hidden="true" />
          </button>
        </div>
        <div className="grp">
          <button
            type="button"
            onClick={() => mapHandleRef.current?.zoomIn()}
            aria-label="Zoom in"
            title="Zoom in"
          >
            <Plus size={19} weight="light" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => mapHandleRef.current?.zoomOut()}
            aria-label="Zoom out"
            title="Zoom out"
          >
            <Minus size={19} weight="light" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Active polygon draw banner */}
      <div className={`drawhint glass-dark ${drawState.active ? "on" : ""}`.trim()}>
        <HandPointing size={18} weight="light" aria-hidden="true" />
        <span className="text-sm font-medium">
          {drawState.vertexCount === 0
            ? "Tap each corner of your land"
            : `${drawState.vertexCount} corner${drawState.vertexCount > 1 ? "s" : ""} · tap Finish when done`}
        </span>
        <Button
          variant="lime"
          size="sm"
          onClick={() => {
            mapHandleRef.current?.finishDraw();
          }}
        >
          Finish
        </Button>
        <IconButton
          flat
          sm
          onClick={() => {
            mapHandleRef.current?.cancelDraw();
            if (typeof window !== "undefined" && window.innerWidth <= 760) {
              wzSheet.set(1);
            }
          }}
          aria-label="Cancel drawing"
        >
          <X size={15} weight="light" aria-hidden="true" />
        </IconButton>
      </div>

      {/* Floating 3-size wizard panel */}
      <Panel
        panelKey="check-wizard"
        panelRef={wzPanelRef}
        topSlot={<BottomSheetHandle controller={wzSheet} />}
        tabLabel="Check my plot"
        tabIcon={<MapPinArea size={18} weight="light" />}
        tabTop="12px"
        sizerEnabled
        className={`wz ${savedOpen ? "opacity-0 pointer-events-none" : ""}`.trim()}
        ariaLabel="Plot check"
        inert={savedOpen}
        ariaHidden={savedOpen}
      >

        <div className="wz-head">
          <div className="wz-title">
            <h1>{messages.check.title}</h1>
          </div>
          <div className="steps" role="list">
            <button
              type="button"
              className={`stp ${numericStep > 1 && canAdvanceStep1 ? "done" : ""}`.trim()}
              aria-current={wizardStep === 1 ? "step" : undefined}
              disabled={wizardStep === "check"}
              onClick={() => goStep(1)}
            >
              <span className="n">1</span>
              <span>{messages.check.stepPlotTab.replace(/^1\.\s*/, "")}</span>
            </button>
            <button
              type="button"
              className={`stp ${wizardStep === 3 ? "done" : ""}`.trim()}
              aria-current={wizardStep === 2 ? "step" : undefined}
              disabled={!canAdvanceStep1 || wizardStep === "check"}
              onClick={() => goStep(2)}
            >
              <span className="n">2</span>
              <span>{messages.check.stepDetailsTab.replace(/^2\.\s*/, "")}</span>
            </button>
            <button
              type="button"
              className="stp"
              aria-current={wizardStep === 3 ? "step" : undefined}
              disabled={!auditResult || wizardStep === "check"}
              onClick={() => {
                if (auditResult) goStep(3);
              }}
            >
              <span className="n">3</span>
              <span>{messages.check.stepReportTab.replace(/^3\.\s*/, "")}</span>
            </button>
          </div>
        </div>

        <div ref={wizardBodyRef} className="wz-body">
          {isOffline ? (
            <div className="mb-3">
              <StatusBanner tone="review">
                {interpolate(messages.common.offlineNotice, {
                  assistant: BRAND.assistantName,
                })}
              </StatusBanner>
            </div>
          ) : null}

          {quotaNotice ? (
            <div className="mb-3">
              <StatusBanner tone="review">
                {interpolate(messages.common.quotaNotice, {
                  assistant: BRAND.assistantName,
                })}
              </StatusBanner>
            </div>
          ) : null}

          {wizardStep === 1 ? (
            <div className="pane">
              <div>
                <h2 className="q">{messages.check.step1Title}</h2>
                <p className="qs">
                  {messages.check.subtitle}
                </p>
              </div>

              <div className="abar">
                <AssistantOrb size="sm" state={assistantOrbState} />
                <span className="t">
                  <b>Speak or snap to fill</b>
                  Sinhala, Tamil, English, Singlish or Tanglish
                </span>
                <IconButton
                  onClick={openAtlasVoice}
                  aria-label={`Speak to ${BRAND.assistantName}`}
                  title={`Speak to ${BRAND.assistantName}`}
                >
                  <Microphone size={19} weight="light" aria-hidden="true" />
                </IconButton>
                <IconButton
                  onClick={openDeedSnap}
                  aria-label="Snap your deed or permit"
                  title="Snap your deed or permit"
                >
                  <Camera size={19} weight="light" aria-hidden="true" />
                </IconButton>
              </div>

              <div className="ways">
                <button
                  type="button"
                  className="way"
                  aria-pressed={activeWay === "gps"}
                  aria-busy={isLocatingGps}
                  disabled={isLocatingGps}
                  onClick={handleUseGps}
                >
                  <span className="wi" aria-hidden="true">
                    {isLocatingGps ? (
                      <span className="gps-spin" />
                    ) : (
                      <CrosshairSimple size={22} weight="light" />
                    )}
                  </span>
                  <span>
                    <b>
                      {isLocatingGps
                        ? messages.check.locatingGps
                        : messages.check.captureLocation}
                    </b>
                    <span className="s">
                      {messages.check.areaHelp}
                    </span>
                  </span>
                  <CaretRight
                    size={18}
                    weight="light"
                    className="way-caret"
                    aria-hidden="true"
                  />
                </button>

                <button
                  type="button"
                  className="way"
                  aria-pressed={activeWay === "draw"}
                  onClick={handleStartPolygonDraw}
                >
                  <span className="wi" aria-hidden="true">
                    <Polygon size={22} weight="light" />
                  </span>
                  <span>
                    <b>{messages.check.drawCorners}</b>
                    <span className="s">
                      {messages.check.drawModeStarted}
                    </span>
                  </span>
                  <CaretRight
                    size={18}
                    weight="light"
                    className="way-caret"
                    aria-hidden="true"
                  />
                </button>

                <label className="way cursor-pointer">
                  <span className="wi" aria-hidden="true">
                    <FileArrowUp size={22} weight="light" />
                  </span>
                  <span>
                    <b>{messages.check.uploadMap}</b>
                    <span className="s">
                      KML or GeoJSON
                    </span>
                  </span>
                  <CaretRight
                    size={18}
                    weight="light"
                    className="way-caret"
                    aria-hidden="true"
                  />
                  <input
                    type="file"
                    accept=".kml,.geojson,.json"
                    hidden
                    onChange={handleMapFileUpload}
                  />
                </label>
              </div>

              {proposedPin ? (
                <div className="confirm-card" role="region" aria-label={proposedPin.label}>
                  <div className="flex items-start gap-2">
                    <MapPin
                      size={18}
                      weight="fill"
                      className="mt-0.5 shrink-0 text-[var(--forest-3)]"
                      aria-hidden="true"
                    />
                    <div className="grid gap-1 text-xs">
                      <b>{proposedPin.label}</b>
                      <span className="num text-[var(--ink-2)]">
                        {proposedPin.lat.toFixed(6)}, {proposedPin.lon.toFixed(6)}
                      </span>
                    </div>
                  </div>
                  <div className="confirm-actions">
                    <button
                      type="button"
                      className="sug-chip font-semibold"
                      onClick={() => handleConfirmProposedPin(proposedPin)}
                    >
                      {messages.atlas.proposedPinConfirmBtn}
                    </button>
                    <button
                      type="button"
                      className="sug-chip"
                      onClick={() => setProposedPin(null)}
                    >
                      {messages.atlas.proposedPinDismissBtn}
                    </button>
                  </div>
                </div>
              ) : null}

              {geometry ? (
                <div className="plot-sum">
                  <Polygon
                    size={28}
                    weight="light"
                    className="shrink-0 text-[var(--lime)]"
                    aria-hidden="true"
                  />
                  <div className="grow">
                    <div className="big">
                      <span>{displayHa}</span>
                      <small>ha</small>
                    </div>
                    <div className="text-[12.5px] opacity-80">{plotHowText}</div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm bg-white/15 text-white hover:bg-white/25"
                    onClick={handleStartPolygonDraw}
                  >
                    <PencilSimple size={15} weight="light" aria-hidden="true" />
                    <span>Change</span>
                  </button>
                </div>
              ) : null}

              {isPointPlot ? (
                <div className="field">
                  <div className="flabel">
                    <span className="label">Plot size</span>
                    <span className="small">Hectares</span>
                  </div>
                  <label className={`input ${areaTooLarge ? "bad" : ""}`.trim()}>
                    <Ruler
                      size={18}
                      weight="light"
                      className="adorn"
                      aria-hidden="true"
                    />
                    <input
                      inputMode="decimal"
                      value={areaInput}
                      onChange={(e) => setAreaInput(e.target.value)}
                      aria-label="Plot size in hectares"
                    />
                    <span className="adorn">ha</span>
                  </label>
                  {areaTooLarge ? (
                    <span className="err">
                      <WarningCircle size={15} weight="fill" aria-hidden="true" />
                      <span>
                        Over 4.00 ha: please draw all corners on the map.
                      </span>
                    </span>
                  ) : (
                    <span className="hint">
                      A single pin is fine up to 4.00 ha. Bigger plots need their
                      corners drawn.
                    </span>
                  )}
                </div>
              ) : null}

              {mapError ? (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-[14px] bg-[var(--block-bg)] p-3 text-xs text-[var(--block)]"
                >
                  <WarningCircle
                    size={16}
                    weight="fill"
                    className="mt-0.5 shrink-0"
                    aria-hidden="true"
                  />
                  <span>{mapError}</span>
                </div>
              ) : null}

              {mapNotice ? (
                <div
                  ref={mapNoticeRef}
                  className="rounded-[14px] bg-[var(--lime-soft)] px-3 py-2.5 text-xs text-[var(--ink-2)]"
                >
                  {mapNotice}
                </div>
              ) : null}

              <details
                ref={villageFallbackRef}
                className="more"
                open={villageOpen}
                onToggle={(e) =>
                  setVillageOpen((e.currentTarget as HTMLDetailsElement).open)
                }
              >
                <summary>
                  <MagnifyingGlass size={17} weight="light" aria-hidden="true" />
                  <span>{messages.check.villageSearchLabel}</span>
                  <CaretDown
                    size={16}
                    weight="light"
                    className="more-caret"
                    aria-hidden="true"
                  />
                </summary>
                <div className="in">
                  <div className="flex gap-2">
                    <label className="input flex-1">
                      <input
                        value={villageQuery}
                        onChange={(e) => setVillageQuery(e.target.value)}
                        placeholder="Village or GN division, e.g. Dodangoda"
                        aria-label="Village or GN division"
                      />
                    </label>
                    <Button
                      variant="dark"
                      onClick={() => void runVillageLookup(villageQuery)}
                      disabled={isSearchingVillage}
                    >
                      {isSearchingVillage ? "..." : "Find"}
                    </Button>
                  </div>
                  <span className="hint">
                    Moves the map to the village centre. It does not set your
                    plot.
                  </span>

                  {villageNote ? (
                    <span className="small text-[var(--review)]">{villageNote}</span>
                  ) : null}

                  {villageResults.length > 0 ? (
                    <div className="grid gap-1.5">
                      {villageResults.map((item) => (
                        <button
                          key={item.adm4_pcode || `${item.gn_division}-${item.center_lat}`}
                          type="button"
                          onClick={() => handleSelectVillageCentroid(item)}
                          className="flex items-center justify-between gap-2 rounded-[12px] bg-[var(--surface-2)] px-3 py-2.5 text-left text-xs transition-colors hover:bg-[var(--lime-soft)]"
                        >
                          <span>
                            <b className="block text-[13px] text-[var(--ink)]">
                              {item.gn_division}
                            </b>
                            <span className="small">
                              {item.ds_division}, {item.district}
                            </span>
                          </span>
                          <MapPin
                            size={16}
                            weight="light"
                            className="shrink-0 text-[var(--forest-3)]"
                            aria-hidden="true"
                          />
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              </details>

              <details className="more">
                <summary>
                  <Hash size={17} weight="light" aria-hidden="true" />
                  <span>{messages.check.manualCoordsBtn}</span>
                  <CaretDown
                    size={16}
                    weight="light"
                    className="more-caret"
                    aria-hidden="true"
                  />
                </summary>
                <div className="in">
                  <div className="row2">
                    <div className="field">
                      <span className="label">Latitude</span>
                      <label className="input">
                        <input
                          inputMode="decimal"
                          value={latInput}
                          onChange={(e) => setLatInput(e.target.value)}
                          placeholder="6.580000"
                        />
                      </label>
                    </div>
                    <div className="field">
                      <span className="label">Longitude</span>
                      <label className="input">
                        <input
                          inputMode="decimal"
                          value={lonInput}
                          onChange={(e) => setLonInput(e.target.value)}
                          placeholder="80.120000"
                        />
                      </label>
                    </div>
                  </div>
                  <Button variant="line" onClick={handleSetPinFromInputs}>
                    <MapPin size={17} weight="light" aria-hidden="true" />
                    <span>Set pin</span>
                  </Button>
                  <span className="hint">
                    Use 6 decimal places, as on GPS apps.
                  </span>
                </div>
              </details>

              <div className="flex flex-wrap items-center gap-2">
                <PwaInstallButton label={messages.pwa.installApp} />
              </div>
              <IosInstallHint
                hintText={messages.pwa.iosHint}
                dismissLabel={messages.pwa.dismissHint}
              />
            </div>
          ) : null}

          {wizardStep === 2 ? (
            <div className="pane">
              <div>
                <h2 className="q">{messages.check.step2Title}</h2>
                <p className="qs">
                  {messages.check.deedSubtitle}
                </p>
              </div>

              <div className="abar">
                <AssistantOrb size="sm" state={assistantOrbState} />
                <span className="t">
                  <b>
                    {interpolate(messages.check.quickTitle, {
                      assistant: BRAND.assistantName,
                    })}
                  </b>
                  {messages.check.quickHint}
                </span>
                <IconButton
                  onClick={openAtlasVoice}
                  aria-label={`Speak to ${BRAND.assistantName}`}
                  title={`Speak to ${BRAND.assistantName}`}
                >
                  <Microphone size={19} weight="light" aria-hidden="true" />
                </IconButton>
                <IconButton
                  onClick={() => deedUploadRef.current?.openCamera()}
                  aria-label="Snap your deed or permit"
                  title="Snap your deed or permit"
                >
                  <Camera size={19} weight="light" aria-hidden="true" />
                </IconButton>
              </div>

              <div className="opts" role="radiogroup" aria-label="Paper status">
                <button
                  type="button"
                  className="opt"
                  role="radio"
                  aria-checked={legalityTier === 1}
                  onClick={() => setLegalityTier(1)}
                >
                  <span className="rad" />
                  <span>
                    <b>{messages.check.tier1Title}</b>
                    <span className="s">{messages.check.tier1Desc}</span>
                  </span>
                </button>
                <button
                  type="button"
                  className="opt"
                  role="radio"
                  aria-checked={legalityTier === 2}
                  onClick={() => setLegalityTier(2)}
                >
                  <span className="rad" />
                  <span>
                    <b>{messages.check.tier2Title}</b>
                    <span className="s">{messages.check.tier2Desc}</span>
                  </span>
                </button>
                <button
                  type="button"
                  className="opt"
                  role="radio"
                  aria-checked={legalityTier === 3}
                  onClick={() => setLegalityTier(3)}
                >
                  <span className="rad" />
                  <span>
                    <b>{messages.check.tier3Title}</b>
                    <span className="s">{messages.check.tier3Desc}</span>
                  </span>
                </button>
              </div>

              <DeedUploadCard
                ref={deedUploadRef}
                language={lang}
                legalityTier={legalityTier}
                isOffline={isOffline}
                pendingOfflinePhoto={pendingOfflinePhoto}
                onOfflinePhotoReady={setPendingOfflinePhoto}
                onIntakeComplete={(res) => handleIntakeComplete(res)}
              />

              <div className="flex items-center justify-between">
                <span className="label text-[15px]">Land details</span>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={handleResetPaperFields}
                >
                  <ArrowCounterClockwise
                    size={15}
                    weight="light"
                    aria-hidden="true"
                  />
                  <span>Clear</span>
                </Button>
              </div>

              <div className="field">
                <div className="flabel">
                  <span className="label">Owner name</span>
                  {renderFillBadge("owner_name")}
                </div>
                <label className={fieldInputClass("owner_name")}>
                  <input
                    value={ownerName}
                    onChange={(e) => updatePaperField("owner_name", e.target.value, setOwnerName)}
                    placeholder="e.g. K. Perera"
                  />
                </label>
              </div>

              <div className="field">
                <div className="flabel">
                  <span className="label">Land size on the deed</span>
                  <span className="small">Acres, roods, perches</span>
                </div>
                <div className="row3">
                  <label className={fieldInputClass("acres")}>
                    <input
                      inputMode="numeric"
                      value={acresInput}
                      onChange={(e) => updatePaperField("acres", e.target.value, setAcresInput)}
                      placeholder="0"
                      aria-label="Acres"
                    />
                    <span className="adorn">A</span>
                  </label>
                  <label className={fieldInputClass("roods")}>
                    <input
                      inputMode="numeric"
                      value={roodsInput}
                      onChange={(e) => updatePaperField("roods", e.target.value, setRoodsInput)}
                      placeholder="0"
                      aria-label="Roods"
                    />
                    <span className="adorn">R</span>
                  </label>
                  <label className={fieldInputClass("perches")}>
                    <input
                      inputMode="numeric"
                      value={perchesInput}
                      onChange={(e) => updatePaperField("perches", e.target.value, setPerchesInput)}
                      placeholder="0"
                      aria-label="Perches"
                    />
                    <span className="adorn">P</span>
                  </label>
                </div>
                {renderFillBadge("acres") || renderFillBadge("perches")}
                <span className="hint">
                  {arpPreviewHa !== null
                    ? `${arpPreviewHa.toFixed(2)} ha on deed. We compare this with the size you marked on the map.`
                    : "We compare this with the size you marked on the map."}
                </span>
              </div>

              <div className="row2 items-start">
                <div className="field">
                  <div className="flabel">
                    <span className="label">District on the deed</span>
                  </div>
                  <label className={fieldInputClass("district")}>
                    <input
                      value={deedDistrict}
                      onChange={(e) => updatePaperField("district", e.target.value, setDeedDistrict)}
                      placeholder="e.g. Kalutara"
                    />
                  </label>
                  {renderFillBadge("district")}
                </div>
                <div className="field">
                  <div className="flabel">
                    <span className="label">Village / GN division</span>
                  </div>
                  <label className={fieldInputClass("gn_division")}>
                    <input
                      value={deedGn}
                      onChange={(e) => updatePaperField("gn_division", e.target.value, setDeedGn)}
                      placeholder="e.g. Dodangoda"
                    />
                  </label>
                  {renderFillBadge("gn_division")}
                </div>
              </div>

              <div className="field">
                <div className="flabel">
                  <span className="label">Rubber permit number</span>
                  {renderFillBadge("permit_number")}
                </div>
                <label className={fieldInputClass("permit_number")}>
                  <IdentificationCard
                    size={18}
                    weight="light"
                    className="adorn"
                    aria-hidden="true"
                  />
                  <input
                    value={permitCode}
                    onChange={(e) => updatePaperField("permit_number", e.target.value, setPermitCode)}
                    placeholder="e.g. 2018/1/RP/04/S/KL/0088"
                  />
                </label>
                <span className="hint">
                  From your Rubber Development Department permit.
                </span>
              </div>

              <div className="field">
                <div className="flabel">
                  <span className="label">
                    Permit reference <span className="small">(optional)</span>
                  </span>
                  {renderFillBadge("rdd_reference_id")}
                </div>
                <label className={fieldInputClass("rdd_reference_id")}>
                  <input
                    value={rddReferenceId}
                    onChange={(e) => updatePaperField("rdd_reference_id", e.target.value, setRddReferenceId)}
                    placeholder="Reference ID, if you have one"
                  />
                </label>
              </div>

              {auditError ? (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-[14px] bg-[var(--block-bg)] p-3 text-xs text-[var(--block)]"
                >
                  <WarningCircle
                    size={16}
                    weight="fill"
                    className="mt-0.5 shrink-0"
                    aria-hidden="true"
                  />
                  <span>{auditError}</span>
                </div>
              ) : null}

              <Button
                variant="line"
                disabled={isSavingOffline}
                onClick={() => void handleSaveForLater()}
              >
                <BookmarkSimple size={17} weight="light" aria-hidden="true" />
                <span>
                  {isSavingOffline
                    ? messages.check.savingOfflineBtn
                    : messages.check.saveForLaterBtn}
                </span>
              </Button>
            </div>
          ) : null}

          {wizardStep === "check" ? (
            <CheckingStepsPane
              activeStepIndex={checkActiveStep}
              completedCount={checkCompletedCount}
            />
          ) : null}

          {wizardStep === 3 && auditResult ? (
            <VerdictResultPanel
              result={auditResult}
              language={lang}
              acres={parseOptionalNumber(acresInput)}
              roods={parseOptionalNumber(roodsInput)}
              perches={parseOptionalNumber(perchesInput)}
              ownerName={ownerName || null}
              permitCode={permitCode || null}
              legalityTier={legalityTier}
              onCheckAnother={handleCheckAnother}
            />
          ) : null}
        </div>

        {wizardStep === 1 || wizardStep === 2 ? (
          <div className="wz-foot">
            {wizardStep === 2 ? (
              <Button variant="line" onClick={() => goStep(1)}>
                <ArrowLeft size={17} weight="light" aria-hidden="true" />
                <span>{messages.nav.back}</span>
              </Button>
            ) : null}
            <span className="grow why">{stepWhyText}</span>
            <Button
              variant="lime"
              split
              noRot
              disabled={wizardStep === 1 ? !canAdvanceStep1 : false}
              splitIcon={<ArrowRight size={17} weight="regular" />}
              onClick={() => {
                if (wizardStep === 1) {
                  goStep(2);
                } else {
                  void handleRunCheck();
                }
              }}
            >
              {wizardStep === 1 ? messages.howItWorks.nextBtn : messages.check.checkBtn}
            </Button>
          </div>
        ) : null}
      </Panel>

      {/* Saved plots slide-over drawer */}
      <OfflineDraftQueueCard
        open={savedOpen}
        onClose={() => setSavedOpen(false)}
        language={lang}
        isOffline={isOffline}
        isSyncing={isSyncingOffline}
        drafts={drafts}
        statusMessage={queueStatusMessage}
        statusError={queueStatusError}
        onSyncAll={() => void handleSyncSavedDrafts()}
        onClearAll={() => void handleClearAllSavedDrafts()}
        onRemoveDraft={(id) => void handleRemoveSingleDraft(id)}
        onLoadDraft={handleLoadDraftIntoForm}
        onViewResult={handleViewDraftResult}
      />

      {walkMode ? (
        <div className="walk-bar" role="region" aria-label={messages.atlas.walkModeTitle}>
          <b className="text-xs">{messages.atlas.walkModeTitle}</b>
          <span className="num text-xs text-[var(--ink-2)]">
            {walkCorners.length} {messages.atlas.walkCornersLabel}
          </span>
          <button
            type="button"
            className="sug-chip font-semibold"
            disabled={walkBusy}
            onClick={() => void handleAddWalkCorner()}
          >
            {messages.atlas.walkAddCornerBtn}
          </button>
          <button
            type="button"
            className={`sug-chip ${walkVoiceActive ? "bg-[var(--lime-soft)]" : ""}`.trim()}
            disabled={walkBusy}
            onClick={toggleWalkVoiceListener}
          >
            <Microphone size={13} weight={walkVoiceActive ? "fill" : "light"} aria-hidden="true" />
            <span>{messages.atlas.walkVoiceNextHint}</span>
          </button>
          <button
            type="button"
            className="sug-chip"
            disabled={walkCorners.length === 0 || walkBusy}
            onClick={() => setWalkCorners((prev) => prev.slice(0, -1))}
          >
            {messages.atlas.walkUndoBtn}
          </button>
          <button
            type="button"
            className="sug-chip font-semibold"
            disabled={walkCorners.length < 3 || walkBusy}
            onClick={() => void handleFinishBoundaryWalk()}
          >
            {messages.atlas.walkClosePolygonBtn}
          </button>
          <button
            type="button"
            className="sug-chip"
            disabled={walkBusy}
            onClick={handleCancelBoundaryWalk}
          >
            {messages.atlas.walkCancelBtn}
          </button>
        </div>
      ) : null}

      {/* Shared right-side assistant panel */}
      <AssistantPanel
        open={assistantOpen}
        onClose={() => setAssistantOpen(false)}
        activeTab="check"
        userName="there"
        question="How can I help with your land?"
        hint={`${BRAND.assistantName} fills fields for you to check. It never guesses your location and never changes your result.`}
        suggestions={assistantSuggestions}
        screenContext={screenContext}
        getScreenContext={() => screenContextRef.current}
        actionRegistry={plotCheckActionRegistry}
        isOffline={isOffline}
        voiceTriggerSeq={voiceTriggerSeq}
        onUiActions={handleAtlasUiActions}
        onIntakeResult={(intake) => handleIntakeComplete(intake)}
        onAuditResult={(res) => {
          setAuditResult(res);
          goStep(3);
        }}
        onConfirmProposedPin={handleConfirmProposedPin}
        onDismissProposedPin={() => setProposedPin(null)}
        onFocusMap={() => {
          setAssistantOpen(false);
          mapHandleRef.current?.flyToPlot();
        }}
        onOrbStateChange={setAssistantOrbState}
      />
    </>
  );
}
