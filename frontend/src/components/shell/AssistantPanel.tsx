"use client";

import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  ArrowsInSimple,
  ArrowsOutSimple,
  ArrowUp,
  BookOpen,
  Camera,
  CaretDown,
  CheckCircle,
  Circle,
  ClockCounterClockwise,
  FolderOpen,
  MapPin,
  Microphone,
  Paperclip,
  Plus,
  Sparkle,
  SpeakerHigh,
  SpeakerSlash,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import CameraCaptureModal from "@/components/ui/CameraCaptureModal";
import FormattedReplyText from "@/components/ui/FormattedReplyText";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import { IconButton } from "@/components/kit/Button";
import { Chip, DesignOnlyBadge } from "@/components/kit/Chip";
import { PopoverMenu } from "@/components/kit/PopoverMenu";
import { useToast } from "@/components/kit/ToastProvider";
import {
  AssistantOrb,
  type AssistantOrbState,
} from "@/components/shell/AssistantOrb";
import { AssistantResultCard } from "@/components/shell/AssistantResultCard";
import { BRAND } from "@/config/brand";
import {
  ApiError,
  assistWithAtlasStream,
  type AtlasActiveTab,
  type AtlasAssistResponse,
  type AtlasConfirmationAction,
  type AtlasConfirmationCard,
  type AtlasDraftPlotsReview,
  type AtlasImportPreview,
  type AtlasImportSummary,
  type AtlasMatchedPlotSummary,
  type AtlasProposedPin,
  type AtlasUiAction,
  type DocumentIntakeResult,
  type KBCitation,
  type LanguageCode,
  type PlotAuditResult,
  type TraceStep,
} from "@/lib/api";
import {
  dedupeUiActionsAgainstPending,
  executeClientActions,
  MAX_ACTION_ROUND_TRIPS,
  type ClientActionRegistry,
} from "@/lib/atlasActionExecutor";
import {
  buildAtlasHistoryPayload,
  formatAttachmentSize,
  getSpeechRecognitionLang,
  MAX_COMPOSER_ATTACHMENTS,
  mergeLiveStep,
  stripMarkdownForSpeech,
  validateComposerAttachment,
  type AtlasLiveStepItem,
} from "@/lib/atlasFormatting";
import { getBlockCodeLabel, getToolLabel } from "@/lib/humanLabels";
import { interpolate } from "@/lib/i18n";

interface BrowserSpeechRecognitionAlternative {
  transcript: string;
}

interface BrowserSpeechRecognitionResult {
  isFinal: boolean;
  length: number;
  [index: number]: BrowserSpeechRecognitionAlternative;
}

interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: BrowserSpeechRecognitionResult;
  };
}

interface BrowserSpeechRecognitionErrorEvent {
  error: string;
}

interface BrowserSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((event: BrowserSpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type BrowserSpeechRecognitionCtor = new () => BrowserSpeechRecognition;

function getSpeechRecognitionCtor(): BrowserSpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    SpeechRecognition?: BrowserSpeechRecognitionCtor;
    webkitSpeechRecognition?: BrowserSpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

export interface AssistantSuggestion {
  label: string;
  query: string;
  icon?: ReactNode;
}

export interface AssistantTurn {
  id: string;
  role: "user" | "assistant";
  content: string;
  transcript?: string | null;
  isTranscribing?: boolean;
  attachmentName?: string | null;
  attachmentSize?: number | null;
  attachmentsMeta?: { name: string; size: number }[];
  blocked?: boolean;
  blockCode?: string | null;
  errorMessage?: string | null;
  suggestions?: string[];
  citations?: KBCitation[];
  toolTrace?: TraceStep[];
  matchedPlots?: AtlasMatchedPlotSummary[];
  auditResult?: PlotAuditResult | null;
  confirmationCard?: AtlasConfirmationCard | null;
  importPreview?: AtlasImportPreview | null;
  importSummary?: AtlasImportSummary | null;
  draftPlotsReview?: AtlasDraftPlotsReview | null;
  proposedPin?: AtlasProposedPin | null;
}

export interface AssistantFocusedPlot {
  plotId: string;
  plotRef: string;
  status: "pass" | "review" | "block";
  statusLabel: string;
  village?: string;
}

export interface AssistantProactiveOpener {
  text: string;
  suggestions: readonly AssistantSuggestion[];
}

export interface AssistantPanelProps {
  open: boolean;
  onClose: () => void;
  activeTab: AtlasActiveTab;
  idToken?: string | null;
  userName?: string;
  question?: string;
  hint?: string;
  suggestions?: readonly AssistantSuggestion[];
  proactiveOpener?: AssistantProactiveOpener | null;
  focusedPlot?: AssistantFocusedPlot | null;
  onClearFocusedPlot?: () => void;
  screenContext?: Record<string, unknown>;
  getScreenContext?: () => Record<string, unknown>;
  actionRegistry?: ClientActionRegistry;
  isOffline?: boolean;
  initialPrompt?: string | null;
  onInitialPromptConsumed?: () => void;
  voiceTriggerSeq?: number;
  onUiActions?: (actions: AtlasUiAction[]) => void;
  onIntakeResult?: (intake: DocumentIntakeResult) => void;
  onAuditResult?: (result: PlotAuditResult) => void;
  onSelectPlot?: (plot: AtlasMatchedPlotSummary) => void;
  onConfirmProposedPin?: (pin: AtlasProposedPin) => void;
  onDismissProposedPin?: () => void;
  onFocusMap?: () => void;
  onOrbStateChange?: (state: AssistantOrbState) => void;
}

const MAX_VOICE_RECORDING_SECONDS = 60;

function formatElapsedSeconds(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function isLanguageCode(value: unknown): value is LanguageCode {
  return value === "en" || value === "si" || value === "ta";
}

const SAMPLE_EARLIER_CHATS = [
  { title: "Plots near Sinharaja", meta: "Today, 10:42" },
  { title: "Why is RT-KAL-011 blocked?", meta: "Yesterday" },
  { title: "Fill land details from my deed", meta: "7 Dec" },
];

export function AssistantPanel({
  open,
  onClose,
  activeTab,
  idToken = null,
  userName = "there",
  question = "How can I help?",
  hint = "Ask about a plot, EU forest rules, or attach a deed photo.",
  suggestions = [],
  proactiveOpener = null,
  focusedPlot = null,
  onClearFocusedPlot,
  screenContext = {},
  getScreenContext,
  actionRegistry,
  isOffline = false,
  initialPrompt = null,
  onInitialPromptConsumed,
  voiceTriggerSeq = 0,
  onUiActions,
  onIntakeResult,
  onAuditResult,
  onSelectPlot,
  onConfirmProposedPin,
  onDismissProposedPin,
  onFocusMap,
  onOrbStateChange,
}: AssistantPanelProps) {
  const { lang, messages } = useLanguage();
  const { showToast } = useToast();

  const [wide, setWide] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState<
    "listening" | "paused" | "thinking"
  >("listening");
  const [voiceElapsedSec, setVoiceElapsedSec] = useState(0);
  const [voiceTranscript, setVoiceTranscript] = useState(
    messages.atlas.voicePromptMulti,
  );

  const [turns, setTurns] = useState<AssistantTurn[]>([]);
  const [inputText, setInputText] = useState("");
  const [attachedFiles, setAttachedFiles] = useState<File[]>([]);
  const [activePendingConfirmation, setActivePendingConfirmation] =
    useState<AtlasConfirmationCard | null>(null);
  const [voiceRepliesEnabled, setVoiceRepliesEnabled] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [liveSteps, setLiveSteps] = useState<AtlasLiveStepItem[]>([]);
  const [streamingText, setStreamingText] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [micActive, setMicActive] = useState(false);

  const bodyRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const attachBtnRef = useRef<HTMLButtonElement | null>(null);
  const dragCounterRef = useRef(0);
  const activeStreamAbortRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);
  const conversationLangRef = useRef<LanguageCode | null>(null);

  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const voiceTimerRef = useRef<number | null>(null);
  const voiceSessionIdRef = useRef(0);
  const shouldSubmitAudioRef = useRef(false);
  const voiceTranscriptRef = useRef("");
  const lastVoiceTriggerRef = useRef(0);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const audioSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const micRafRef = useRef<number | null>(null);
  const micMeterRef = useRef<HTMLDivElement | null>(null);

  const orbState: AssistantOrbState = voiceOpen
    ? voiceStatus === "thinking"
      ? "thinking"
      : voiceStatus === "listening"
        ? "listening"
        : "idle"
    : isBusy
      ? "thinking"
      : "idle";

  useEffect(() => {
    onOrbStateChange?.(orbState);
  }, [orbState, onOrbStateChange]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.body.classList.toggle("atlas-open", open);
    document.body.classList.toggle("atlas-wide", open && wide);
    return () => {
      document.body.classList.remove("atlas-open", "atlas-wide");
    };
  }, [open, wide]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      textareaRef.current?.focus({ preventScroll: true });
    }, 320);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const nextHeight = Math.min(120, Math.max(38, el.scrollHeight));
    el.style.height = `${nextHeight}px`;
    el.style.overflowY = el.scrollHeight > 120 ? "auto" : "hidden";
  }, [inputText]);

  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [turns.length, isBusy, liveSteps.length, streamingText]);

  const clearVoiceTimer = () => {
    if (voiceTimerRef.current !== null) {
      window.clearInterval(voiceTimerRef.current);
      voiceTimerRef.current = null;
    }
  };

  const teardownAudioMeter = () => {
    if (micRafRef.current !== null && typeof window !== "undefined") {
      window.cancelAnimationFrame(micRafRef.current);
      micRafRef.current = null;
    }
    if (audioSourceRef.current) {
      try {
        audioSourceRef.current.disconnect();
      } catch {
        // Ignore disconnect errors.
      }
      audioSourceRef.current = null;
    }
    if (analyserRef.current) {
      try {
        analyserRef.current.disconnect();
      } catch {
        // Ignore disconnect errors.
      }
      analyserRef.current = null;
    }
    if (audioCtxRef.current) {
      try {
        void audioCtxRef.current.close();
      } catch {
        // Ignore AudioContext close errors.
      }
      audioCtxRef.current = null;
    }
    if (micMeterRef.current) {
      for (let i = 0; i < 5; i += 1) {
        micMeterRef.current.style.setProperty(`--b${i}`, "0.28");
      }
    }
    setMicActive(false);
  };

  const startAudioMeter = (stream: MediaStream) => {
    teardownAudioMeter();
    if (typeof window === "undefined") return;
    const AudioCtxCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtxCtor) return;
    try {
      const ctx = new AudioCtxCtor();
      if (ctx.state === "suspended") {
        void ctx.resume().catch(() => {});
      }
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.72;
      source.connect(analyser);
      audioCtxRef.current = ctx;
      audioSourceRef.current = source;
      analyserRef.current = analyser;
      setMicActive(true);

      const reducedMotion =
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (reducedMotion) return;

      const data = new Uint8Array(analyser.fftSize);
      let smoothed = 0;
      const tick = () => {
        if (!analyserRef.current || !micMeterRef.current) return;
        analyserRef.current.getByteTimeDomainData(data);
        let sumSq = 0;
        for (let i = 0; i < data.length; i += 1) {
          const norm = (data[i] - 128) / 128;
          sumSq += norm * norm;
        }
        const rms = Math.sqrt(sumSq / data.length);
        const target = Math.min(1, rms * 3.8);
        smoothed = smoothed * 0.65 + target * 0.35;
        const weights = [0.58, 0.85, 1.0, 0.85, 0.58];
        for (let i = 0; i < 5; i += 1) {
          const scale = Math.max(
            0.24,
            Math.min(1, 0.24 + smoothed * weights[i] * 0.76),
          );
          micMeterRef.current.style.setProperty(`--b${i}`, scale.toFixed(3));
        }
        micRafRef.current = window.requestAnimationFrame(tick);
      };
      micRafRef.current = window.requestAnimationFrame(tick);
    } catch {
      teardownAudioMeter();
    }
  };

  const releaseMediaStream = (stream?: MediaStream | null) => {
    teardownAudioMeter();
    const target = stream ?? streamRef.current;
    if (target) {
      target.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors.
        }
      });
    }
    if (!stream || stream === streamRef.current) {
      streamRef.current = null;
    }
  };

  const stopVoiceCapture = (submitRecordedAudio: boolean) => {
    clearVoiceTimer();
    teardownAudioMeter();
    shouldSubmitAudioRef.current = submitRecordedAudio;

    if (recognitionRef.current) {
      try {
        recognitionRef.current.onresult = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.onend = null;
        if (submitRecordedAudio) {
          recognitionRef.current.stop();
        } else {
          recognitionRef.current.abort();
        }
      } catch {
        // Ignore stop errors.
      }
      recognitionRef.current = null;
    }

    const activeRecorder = recorderRef.current;
    if (activeRecorder && activeRecorder.state !== "inactive") {
      try {
        if (!submitRecordedAudio) {
          activeRecorder.ondataavailable = null;
          activeRecorder.onstop = null;
          activeRecorder.onerror = null;
        }
        activeRecorder.stop();
      } catch {
        // Ignore stop errors.
      }
    }
    recorderRef.current = null;

    if (!submitRecordedAudio) {
      voiceSessionIdRef.current += 1;
      audioChunksRef.current = [];
      releaseMediaStream();
    }
  };

  useEffect(() => {
    if (!open && voiceOpen) {
      stopVoiceCapture(false);
      setVoiceOpen(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, voiceOpen]);

  useEffect(() => {
    return () => {
      activeStreamAbortRef.current?.abort();
      stopVoiceCapture(false);
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // Ignore synthesis cancel errors.
        }
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function speakReply(text: string, replyLang?: LanguageCode) {
    if (!voiceRepliesEnabled || typeof window === "undefined") return;
    if (!("speechSynthesis" in window)) return;
    const clean = stripMarkdownForSpeech(text);
    if (!clean) return;
    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(clean);
      utterance.lang = getSpeechRecognitionLang(replyLang ?? lang);
      utterance.rate = 1.0;
      window.speechSynthesis.speak(utterance);
    } catch {
      // Ignore browser SpeechSynthesis unavailability.
    }
  }

  function attachValidatedFiles(incoming: FileList | File[] | null | undefined) {
    if (!incoming) return;
    const list = Array.from(incoming);
    if (list.length === 0) return;

    setAttachedFiles((prev) => {
      const next = [...prev];
      for (const file of list) {
        if (next.length >= MAX_COMPOSER_ATTACHMENTS) {
          setLocalError(messages.atlas.maxAttachmentsReached);
          break;
        }
        const verdict = validateComposerAttachment(
          { name: file.name, size: file.size, type: file.type },
          { allowStructured: activeTab === "watch", allowAudio: true },
        );
        if (!verdict.ok) {
          if (verdict.code === "empty") setLocalError(messages.atlas.attachmentEmpty);
          else if (verdict.code === "too_large") {
            setLocalError(messages.atlas.attachmentTooLarge);
          } else {
            setLocalError(messages.atlas.attachmentUnsupported);
          }
          continue;
        }
        setLocalError(null);
        next.push(file);
      }
      return next;
    });
  }

  async function sendTurn(options: {
    text?: string;
    documentFiles?: File[];
    audioFile?: Blob | null;
    audioMime?: string;
    confirmationAction?: AtlasConfirmationAction | null;
  }) {
    if (isBusy) return;
    const cleanText = (options.text ?? "").trim();
    const docs = options.documentFiles ?? [];
    const audio = options.audioFile ?? null;
    const confAction = options.confirmationAction ?? null;

    if (!cleanText && docs.length === 0 && !audio && !confAction) return;

    if (isOffline) {
      setLocalError(
        interpolate(messages.atlas.offlineNote, {
          assistant: BRAND.assistantName,
        }),
      );
      return;
    }

    setLocalError(null);
    setHistoryOpen(false);
    setLiveSteps([]);
    setStreamingText("");

    requestSeqRef.current += 1;
    const seq = requestSeqRef.current;
    activeStreamAbortRef.current?.abort();
    const abortController = new AbortController();
    activeStreamAbortRef.current = abortController;

    const userTurnId = `u-${Date.now()}`;
    const isVoiceTurn = Boolean(audio && !cleanText && docs.length === 0 && !confAction);
    let receivedEarlyTranscript = "";
    const userDisplay =
      cleanText ||
      (confAction
        ? confAction.decision === "yes"
          ? messages.atlas.confirmYes
          : messages.atlas.confirmNo
        : docs.length > 0
          ? `Attached ${docs.length} file(s): ${docs.map((d) => d.name).join(", ")}`
          : messages.atlas.voiceTranscribing);

    const historyPayload = buildAtlasHistoryPayload(
      turns.map((t) => ({ role: t.role, content: t.content })),
      10,
    );

    setTurns((prev) => [
      ...prev,
      {
        id: userTurnId,
        role: "user",
        content: userDisplay,
        isTranscribing: isVoiceTurn,
        attachmentName: docs.length === 1 ? docs[0].name : null,
        attachmentSize: docs.length === 1 ? docs[0].size : null,
        attachmentsMeta: docs.map((d) => ({ name: d.name, size: d.size })),
      },
    ]);

    setIsBusy(true);

    try {
      const baseContext = getScreenContext ? getScreenContext() : screenContext;
      const liveContext = activePendingConfirmation
        ? { ...baseContext, pending_confirmation: activePendingConfirmation }
        : baseContext;
      const isEmptyMessageTurn = !cleanText && !audio;
      const initialLanguage: LanguageCode =
        isEmptyMessageTurn && conversationLangRef.current
          ? conversationLangRef.current
          : lang;
      let res: AtlasAssistResponse = await assistWithAtlasStream({
        message: cleanText || null,
        activeTab,
        language: initialLanguage,
        screenContext: liveContext,
        history: historyPayload,
        confirmationAction: confAction,
        idToken,
        files: docs,
        audioFile: audio,
        audioFileName: options.audioMime?.includes("mp4")
          ? "voice-note.m4a"
          : "voice-note.webm",
        signal: abortController.signal,
        onTranscript: (trEv) => {
          if (requestSeqRef.current !== seq) return;
          const spoken = trEv.transcript.trim();
          if (!spoken) return;
          receivedEarlyTranscript = spoken;
          setTurns((prev) =>
            prev.map((turn) =>
              turn.id === userTurnId
                ? {
                    ...turn,
                    content: isVoiceTurn ? spoken : turn.content,
                    transcript: spoken,
                    isTranscribing: false,
                  }
                : turn,
            ),
          );
        },
        onStep: (stepEv) => {
          if (requestSeqRef.current !== seq) return;
          setLiveSteps((prev) => mergeLiveStep(prev, stepEv));
        },
        onDelta: (deltaEv) => {
          if (requestSeqRef.current !== seq) return;
          setStreamingText(deltaEv.text);
        },
      });
      if (requestSeqRef.current !== seq) return;

      const finalTranscript = (res.transcript || receivedEarlyTranscript || "").trim();
      if (finalTranscript) {
        setTurns((prev) =>
          prev.map((turn) =>
            turn.id === userTurnId
              ? {
                  ...turn,
                  content: isVoiceTurn ? finalTranscript : turn.content,
                  transcript: finalTranscript,
                  isTranscribing: false,
                }
              : turn,
          ),
        );
      } else if (isVoiceTurn) {
        setTurns((prev) =>
          prev.map((turn) =>
            turn.id === userTurnId
              ? {
                  ...turn,
                  content: messages.atlas.voiceNoteFallbackLabel,
                  isTranscribing: false,
                }
              : turn,
          ),
        );
      }

      let turnLanguage: LanguageCode = isLanguageCode(res.language)
        ? res.language
        : initialLanguage;
      conversationLangRef.current = turnLanguage;

      const combinedTrace: TraceStep[] = [...(res.tool_trace ?? [])];
      const combinedCitations: KBCitation[] = [...(res.citations ?? [])];
      let latestMatchedPlots: AtlasMatchedPlotSummary[] = res.matched_plots ?? [];
      let latestAuditResult: PlotAuditResult | null = res.audit_result ?? null;

      const processImmediateSideEffects = (stepRes: AtlasAssistResponse) => {
        const pending = stepRes.pending_client_actions ?? [];
        const immediate = dedupeUiActionsAgainstPending(
          stepRes.ui_actions ?? [],
          pending,
        );
        if (immediate.length > 0) {
          onUiActions?.(immediate);
        }
        if (stepRes.intake) {
          onIntakeResult?.(stepRes.intake);
        }
        if (stepRes.audit_result) {
          latestAuditResult = stepRes.audit_result;
          onAuditResult?.(stepRes.audit_result);
        }
      };

      processImmediateSideEffects(res);

      let roundTrip = 0;
      const effectiveUserHistoryText = res.transcript || userDisplay;
      let workingHistory = buildAtlasHistoryPayload(
        [
          ...historyPayload,
          ...(effectiveUserHistoryText
            ? [{ role: "user" as const, content: effectiveUserHistoryText }]
            : []),
        ],
        10,
      );
      while (
        res.pending_client_actions &&
        res.pending_client_actions.length > 0 &&
        actionRegistry &&
        roundTrip < MAX_ACTION_ROUND_TRIPS
      ) {
        roundTrip += 1;
        const actionResults = await executeClientActions(
          res.pending_client_actions,
          actionRegistry,
        );
        await new Promise((resolve) => window.setTimeout(resolve, 0));
        if (requestSeqRef.current !== seq) return;
        const nextContext = getScreenContext ? getScreenContext() : screenContext;
        if (res.reply_text) {
          workingHistory = buildAtlasHistoryPayload(
            [...workingHistory, { role: "assistant" as const, content: res.reply_text }],
            10,
          );
        }
        setStreamingText("");
        res = await assistWithAtlasStream({
          message: null,
          activeTab,
          language: turnLanguage,
          screenContext: nextContext,
          history: workingHistory,
          actionResults,
          idToken,
          signal: abortController.signal,
          onStep: (stepEv) => {
            if (requestSeqRef.current !== seq) return;
            setLiveSteps((prev) => mergeLiveStep(prev, stepEv));
          },
          onDelta: (deltaEv) => {
            if (requestSeqRef.current !== seq) return;
            setStreamingText(deltaEv.text);
          },
        });
        if (requestSeqRef.current !== seq) return;
        if (isLanguageCode(res.language)) {
          turnLanguage = res.language;
          conversationLangRef.current = res.language;
        }
        if (res.tool_trace && res.tool_trace.length > 0) {
          combinedTrace.push(...res.tool_trace);
        }
        if (res.citations && res.citations.length > 0) {
          for (const cit of res.citations) {
            if (!combinedCitations.some((c) => c.section_ref === cit.section_ref)) {
              combinedCitations.push(cit);
            }
          }
        }
        if (res.matched_plots && res.matched_plots.length > 0) {
          latestMatchedPlots = res.matched_plots;
        }
        processImmediateSideEffects(res);
      }

      if (res.confirmation_card) {
        if (res.confirmation_card.status === "pending") {
          setActivePendingConfirmation(res.confirmation_card);
        } else {
          setActivePendingConfirmation(null);
          const resolvedCard = res.confirmation_card;
          setTurns((prev) =>
            prev.map((turn) =>
              turn.confirmationCard?.confirmation_id === resolvedCard.confirmation_id
                ? { ...turn, confirmationCard: resolvedCard }
                : turn,
            ),
          );
        }
      } else if (confAction || activePendingConfirmation !== null) {
        setActivePendingConfirmation(null);
      }

      setLiveSteps([]);
      setStreamingText("");
      setTurns((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: "assistant",
          content: res.reply_text,
          blocked: res.blocked,
          blockCode: res.block_code,
          suggestions: res.suggestions ?? [],
          citations: combinedCitations,
          toolTrace: combinedTrace,
          matchedPlots: latestMatchedPlots,
          auditResult: latestAuditResult,
          confirmationCard:
            res.confirmation_card?.status === "pending" ? res.confirmation_card : null,
          importPreview: res.import_preview ?? null,
          importSummary: res.import_summary ?? null,
          draftPlotsReview: res.draft_plots_review ?? null,
          proposedPin: res.proposed_pin ?? null,
        },
      ]);
      speakReply(res.reply_text, turnLanguage);
    } catch (err) {
      if (abortController.signal.aborted || requestSeqRef.current !== seq) {
        return;
      }
      const isQuota =
        err instanceof ApiError &&
        (err.status === 429 || /budget|limit|quota/i.test(err.detail));
      const detail = isQuota
        ? interpolate(messages.common.quotaNotice, {
            assistant: BRAND.assistantName,
          })
        : err instanceof Error
          ? err.message
          : "Could not reach assistant right now.";
      setLiveSteps([]);
      setStreamingText("");
      if (isVoiceTurn && !receivedEarlyTranscript) {
        setTurns((prev) =>
          prev.map((turn) =>
            turn.id === userTurnId
              ? {
                  ...turn,
                  content: messages.atlas.voiceNoteFallbackLabel,
                  isTranscribing: false,
                }
              : turn,
          ),
        );
      }
      setTurns((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: "assistant",
          content: isQuota
            ? ""
            : "Please check your connection or try again in a moment.",
          errorMessage: detail,
        },
      ]);
    } finally {
      if (activeStreamAbortRef.current === abortController) {
        activeStreamAbortRef.current = null;
      }
      if (requestSeqRef.current === seq) {
        setLiveSteps([]);
        setStreamingText("");
        setIsBusy(false);
      }
    }
  }

  function handleConfirmationDecision(
    card: AtlasConfirmationCard,
    decision: "yes" | "no",
  ) {
    if (isBusy || card.status !== "pending") return;
    void sendTurn({
      confirmationAction: {
        confirmation_id: card.confirmation_id,
        decision,
        card,
      },
    });
  }

  useEffect(() => {
    if (!open || !initialPrompt) return;
    const prompt = initialPrompt.trim();
    onInitialPromptConsumed?.();
    if (prompt) {
      void sendTurn({ text: prompt });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialPrompt]);

  useEffect(() => {
    if (!open || voiceTriggerSeq <= lastVoiceTriggerRef.current) return;
    lastVoiceTriggerRef.current = voiceTriggerSeq;
    void startVoiceOverlay();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, voiceTriggerSeq]);

  function handleFormSubmit(event: FormEvent) {
    event.preventDefault();
    const pendingText = inputText.trim();
    const pendingFiles = attachedFiles;
    if (!pendingText && pendingFiles.length === 0) return;
    setInputText("");
    setAttachedFiles([]);
    void sendTurn({ text: pendingText, documentFiles: pendingFiles });
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      const pendingText = inputText.trim();
      const pendingFiles = attachedFiles;
      if (!pendingText && pendingFiles.length === 0) return;
      setInputText("");
      setAttachedFiles([]);
      void sendTurn({ text: pendingText, documentFiles: pendingFiles });
    }
  }

  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const files = event.clipboardData?.files;
    if (files && files.length > 0) {
      event.preventDefault();
      attachValidatedFiles(files);
    }
  }

  function handleDragEnter(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    dragCounterRef.current += 1;
    setIsDragging(true);
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setIsDragging(false);
    }
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    dragCounterRef.current = 0;
    setIsDragging(false);
    attachValidatedFiles(event.dataTransfer.files);
  }

  async function startVoiceOverlay() {
    if (isOffline) {
      setLocalError(
        interpolate(messages.atlas.offlineNote, {
          assistant: BRAND.assistantName,
        }),
      );
      return;
    }

    stopVoiceCapture(false);
    const sessionId = voiceSessionIdRef.current + 1;
    voiceSessionIdRef.current = sessionId;

    setVoiceOpen(true);
    setVoiceStatus("listening");
    setVoiceElapsedSec(0);
    setVoiceTranscript(messages.atlas.voicePromptMulti);
    voiceTranscriptRef.current = "";

    const hasMediaRecorder =
      typeof navigator !== "undefined" &&
      Boolean(navigator.mediaDevices?.getUserMedia) &&
      typeof MediaRecorder !== "undefined";

    if (hasMediaRecorder) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (voiceSessionIdRef.current !== sessionId) {
          releaseMediaStream(stream);
          return;
        }

        streamRef.current = stream;
        audioChunksRef.current = [];
        shouldSubmitAudioRef.current = false;

        const preferred = [
          "audio/webm;codecs=opus",
          "audio/webm",
          "audio/mp4",
          "audio/wav",
        ];
        const supported =
          preferred.find(
            (type) =>
              typeof MediaRecorder.isTypeSupported !== "function" ||
              MediaRecorder.isTypeSupported(type),
          ) || "";
        const recorder = supported
          ? new MediaRecorder(stream, { mimeType: supported })
          : new MediaRecorder(stream);

        recorderRef.current = recorder;

        recorder.ondataavailable = (event) => {
          if (event.data && event.data.size > 0) {
            audioChunksRef.current.push(event.data);
          }
        };

        recorder.onstop = () => {
          clearVoiceTimer();
          const shouldSend =
            shouldSubmitAudioRef.current &&
            voiceSessionIdRef.current === sessionId;
          shouldSubmitAudioRef.current = false;
          const finalMime = (
            recorder.mimeType ||
            supported ||
            "audio/webm"
          ).split(";")[0];
          const blob = new Blob(audioChunksRef.current, { type: finalMime });
          audioChunksRef.current = [];
          recorderRef.current = null;
          releaseMediaStream(stream);

          if (!shouldSend || voiceSessionIdRef.current !== sessionId) {
            return;
          }
          if (blob.size <= 0) {
            setVoiceStatus("paused");
            setVoiceTranscript(messages.atlas.voiceTooShort);
            return;
          }
          setVoiceStatus("thinking");
          setVoiceTranscript(messages.atlas.voiceSending);
          setVoiceOpen(false);
          void sendTurn({ audioFile: blob, audioMime: finalMime });
        };

        recorder.onerror = () => {
          clearVoiceTimer();
          shouldSubmitAudioRef.current = false;
          audioChunksRef.current = [];
          recorderRef.current = null;
          releaseMediaStream(stream);
          if (voiceSessionIdRef.current === sessionId) {
            setVoiceStatus("paused");
            setVoiceTranscript(messages.atlas.micDenied);
          }
        };

        recorder.start(250);
        startAudioMeter(stream);
        clearVoiceTimer();
        voiceTimerRef.current = window.setInterval(() => {
          setVoiceElapsedSec((prev) => {
            const next = prev + 1;
            if (next >= MAX_VOICE_RECORDING_SECONDS) {
              stopVoiceCapture(true);
            }
            return next;
          });
        }, 1000);
        return;
      } catch {
        clearVoiceTimer();
        releaseMediaStream();
        if (voiceSessionIdRef.current !== sessionId) return;
      }
    }

    const SpeechCtor = getSpeechRecognitionCtor();
    if (SpeechCtor) {
      try {
        const recognition = new SpeechCtor();
        recognition.lang = getSpeechRecognitionLang(lang);
        recognition.continuous = false;
        recognition.interimResults = true;

        recognition.onresult = (event: BrowserSpeechRecognitionEvent) => {
          const segments: string[] = [];
          for (let i = 0; i < event.results.length; i += 1) {
            const phrase = event.results[i]?.[0]?.transcript?.trim();
            if (phrase) segments.push(phrase);
          }
          const combined = segments.join(" ").trim();
          if (combined) {
            voiceTranscriptRef.current = combined;
            setVoiceTranscript(combined);
          }
        };

        recognition.onerror = (event: BrowserSpeechRecognitionErrorEvent) => {
          clearVoiceTimer();
          recognitionRef.current = null;
          if (
            event.error === "not-allowed" ||
            event.error === "service-not-allowed"
          ) {
            setVoiceStatus("paused");
            setVoiceTranscript(messages.atlas.micDenied);
          }
        };

        recognition.onend = () => {
          clearVoiceTimer();
          recognitionRef.current = null;
          const spoken = voiceTranscriptRef.current.trim();
          if (spoken && voiceSessionIdRef.current === sessionId) {
            setVoiceStatus("thinking");
            setVoiceOpen(false);
            void sendTurn({ text: spoken });
          } else if (voiceSessionIdRef.current === sessionId) {
            setVoiceStatus("paused");
            setVoiceTranscript(messages.atlas.voiceTooShort);
          }
        };

        recognitionRef.current = recognition;
        recognition.start();
        voiceTimerRef.current = window.setInterval(() => {
          setVoiceElapsedSec((prev) => prev + 1);
        }, 1000);
        return;
      } catch {
        clearVoiceTimer();
        recognitionRef.current = null;
      }
    }

    setVoiceStatus("paused");
    setVoiceTranscript(messages.atlas.micDenied);
  }

  function handleToggleVoiceOverlayMic() {
    if (voiceStatus === "listening") {
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        setVoiceStatus("thinking");
        stopVoiceCapture(true);
        return;
      }
      if (recognitionRef.current) {
        stopVoiceCapture(true);
        return;
      }
      clearVoiceTimer();
      setVoiceStatus("paused");
      return;
    }
    void startVoiceOverlay();
  }

  function handleCloseVoiceOverlay() {
    stopVoiceCapture(false);
    setVoiceElapsedSec(0);
    setVoiceOpen(false);
  }

  return (
    <>
      <section
        className={`atlas ${open ? "on" : ""} ${wide ? "wide" : ""}`.trim()}
        aria-label={`${BRAND.assistantName} assistant`}
        aria-hidden={!open}
        inert={!open}
      >
        <div className="grab" />

        <div className="at-head">
          <AssistantOrb size="sm" state={orbState} />
          <div>
            <b>{BRAND.assistantName}</b>
            <span className="sub">
              {isBusy ? "Working..." : "Your plot assistant"}
            </span>
          </div>
          <span className="grow" />
          <IconButton
            flat
            sm
            aria-pressed={voiceRepliesEnabled}
            onClick={() => {
              setVoiceRepliesEnabled((prev) => {
                const next = !prev;
                if (!next && typeof window !== "undefined" && "speechSynthesis" in window) {
                  try {
                    window.speechSynthesis.cancel();
                  } catch {
                    // Ignore cancel error.
                  }
                }
                return next;
              });
            }}
            aria-label={
              voiceRepliesEnabled
                ? messages.atlas.voiceRepliesOn
                : messages.atlas.voiceRepliesOff
            }
            title={
              voiceRepliesEnabled
                ? messages.atlas.voiceRepliesOn
                : messages.atlas.voiceRepliesOff
            }
          >
            {voiceRepliesEnabled ? (
              <SpeakerHigh size={17} weight="fill" aria-hidden="true" />
            ) : (
              <SpeakerSlash size={17} weight="light" aria-hidden="true" />
            )}
          </IconButton>
          <IconButton
            flat
            sm
            onClick={() => {
              requestSeqRef.current += 1;
              activeStreamAbortRef.current?.abort();
              activeStreamAbortRef.current = null;
              setIsBusy(false);
              setLiveSteps([]);
              setStreamingText("");
              setTurns([]);
              conversationLangRef.current = null;
              setActivePendingConfirmation(null);
              setHistoryOpen(false);
              setLocalError(null);
            }}
            aria-label="New chat"
            title="New chat"
          >
            <Plus size={17} weight="light" aria-hidden="true" />
          </IconButton>
          <IconButton
            flat
            sm
            onClick={() => setHistoryOpen((prev) => !prev)}
            aria-label="Chat history"
            aria-expanded={historyOpen}
            title="Chat history"
          >
            <ClockCounterClockwise size={17} weight="light" aria-hidden="true" />
          </IconButton>
          <IconButton
            flat
            sm
            className="at-expand-btn"
            onClick={() => setWide((prev) => !prev)}
            aria-label={wide ? "Restore panel width" : "Expand"}
            title={wide ? "Restore panel width" : "Expand"}
          >
            {wide ? (
              <ArrowsInSimple size={17} weight="light" aria-hidden="true" />
            ) : (
              <ArrowsOutSimple size={17} weight="light" aria-hidden="true" />
            )}
          </IconButton>
          <IconButton flat sm onClick={onClose} aria-label="Close" title="Close">
            <X size={17} weight="light" aria-hidden="true" />
          </IconButton>
        </div>

        <div ref={bodyRef} className="at-body" role="log" aria-live="polite">
          {turns.length === 0 ? (
            <div className="at-empty">
              <AssistantOrb size="md" state={orbState} />
              <h2 className="at-hello">
                <span className="g">Hello, {userName}</span>
                <span className="q">
                  {focusedPlot
                    ? interpolate(messages.atlas.askingAboutPlot, {
                        plot: `${focusedPlot.plotRef} (${focusedPlot.statusLabel})`,
                      })
                    : question}
                </span>
              </h2>
              {focusedPlot ? (
                <>
                  <div className="small">
                    {focusedPlot.village
                      ? `${focusedPlot.village} | ${hint}`
                      : hint}
                  </div>
                  <div className="sugs">
                    {[
                      messages.atlas.plotQuickWhy,
                      messages.atlas.plotQuickFix,
                      messages.atlas.plotQuickReserve,
                    ].map((quickPrompt) => (
                      <button
                        key={quickPrompt}
                        type="button"
                        className="sug"
                        onClick={() => void sendTurn({ text: quickPrompt })}
                      >
                        <span className="ph-light" aria-hidden="true">
                          <Sparkle size={20} weight="light" />
                        </span>
                        <span>{quickPrompt}</span>
                      </button>
                    ))}
                  </div>
                </>
              ) : proactiveOpener ? (
                <>
                  <div className="opener-card">{proactiveOpener.text}</div>
                  {proactiveOpener.suggestions.length > 0 ? (
                    <div className="sugs">
                      {proactiveOpener.suggestions.map((sug) => (
                        <button
                          key={sug.label}
                          type="button"
                          className="sug"
                          onClick={() => void sendTurn({ text: sug.query })}
                        >
                          <span className="ph-light" aria-hidden="true">
                            {sug.icon ?? <Sparkle size={20} weight="light" />}
                          </span>
                          <span>{sug.label}</span>
                        </button>
                      ))}
                    </div>
                  ) : null}
                </>
              ) : (
                <>
                  <div className="small">{hint}</div>
                  {suggestions.length > 0 ? (
                    <div className="sugs">
                      {suggestions.map((sug) => (
                        <button
                          key={sug.label}
                          type="button"
                          className="sug"
                          onClick={() => void sendTurn({ text: sug.query })}
                        >
                          <span className="ph-light" aria-hidden="true">
                            {sug.icon ?? <Sparkle size={20} weight="light" />}
                          </span>
                          <span>{sug.label}</span>
                        </button>
                      ))}
                    </div>
                  ) : null}
                </>
              )}
            </div>
          ) : (
            <>
              {turns.map((turn) => {
                if (turn.role === "user") {
                  return (
                    <div key={turn.id} className="msg me">
                      <div className="bub">
                        {turn.isTranscribing ? (
                          <div className="inline-flex items-center gap-1.5 font-medium text-[var(--forest-3)]">
                            <Microphone size={15} weight="fill" aria-hidden="true" />
                            <span>{messages.atlas.voiceTranscribing}</span>
                          </div>
                        ) : (
                          <div>{turn.content}</div>
                        )}
                        {turn.attachmentsMeta && turn.attachmentsMeta.length > 0 ? (
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-[var(--ink-2)]">
                            {turn.attachmentsMeta.map((att, idx) => (
                              <span
                                key={`${att.name}-${idx}`}
                                className="inline-flex items-center gap-1"
                              >
                                <Paperclip size={13} weight="light" aria-hidden="true" />
                                <span>{att.name}</span>
                                <span className="num">
                                  ({formatAttachmentSize(att.size)})
                                </span>
                              </span>
                            ))}
                          </div>
                        ) : turn.attachmentName ? (
                          <div className="mt-1.5 flex items-center gap-1.5 text-xs text-[var(--ink-2)]">
                            <Paperclip size={13} weight="light" aria-hidden="true" />
                            <span>{turn.attachmentName}</span>
                            {turn.attachmentSize ? (
                              <span className="num">
                                ({formatAttachmentSize(turn.attachmentSize)})
                              </span>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    </div>
                  );
                }

                const citations = turn.citations ?? [];
                const toolTrace = turn.toolTrace ?? [];
                const matchedPlots = turn.matchedPlots ?? [];
                const turnSuggestions = turn.suggestions ?? [];

                return (
                  <div key={turn.id} className="msg ai">
                    <span className="mt-1">
                      <AssistantOrb size="xs" />
                    </span>
                    <div className="body">
                      {turn.errorMessage ? (
                        <div
                          role="alert"
                          className="rounded-[12px] bg-[var(--review-bg)] p-3 text-xs text-[var(--review)]"
                        >
                          <div className="flex items-center gap-1.5 font-semibold">
                            <WarningCircle size={15} weight="fill" aria-hidden="true" />
                            <span>{turn.errorMessage}</span>
                          </div>
                        </div>
                      ) : null}

                      {turn.blocked ? (
                        <div
                          role="alert"
                          className="rounded-[14px] bg-[var(--block-bg)] p-3 text-[var(--block)]"
                        >
                          {turn.blockCode ? (
                            <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold">
                              <WarningCircle size={15} weight="fill" aria-hidden="true" />
                              <span>{getBlockCodeLabel(turn.blockCode, lang)}</span>
                            </div>
                          ) : null}
                          <FormattedReplyText text={turn.content} />
                        </div>
                      ) : turn.content.trim() &&
                        turn.content.trim() !== (turn.errorMessage ?? "").trim() ? (
                        <FormattedReplyText text={turn.content} />
                      ) : null}

                      {turn.auditResult ? (
                        <AssistantResultCard
                          result={turn.auditResult}
                          language={lang}
                          onViewOnMap={onFocusMap}
                        />
                      ) : null}

                      {turn.proposedPin ? (
                        <div className="confirm-card" role="region" aria-label={turn.proposedPin.label}>
                          <div className="flex items-start gap-2">
                            <MapPin
                              size={16}
                              weight="fill"
                              className="mt-0.5 shrink-0 text-[var(--forest-3)]"
                              aria-hidden="true"
                            />
                            <div className="grid gap-1 text-xs">
                              <b>{turn.proposedPin.label}</b>
                              <span className="num text-[var(--ink-2)]">
                                {turn.proposedPin.lat.toFixed(6)}, {turn.proposedPin.lon.toFixed(6)}
                              </span>
                            </div>
                          </div>
                          {onConfirmProposedPin || onDismissProposedPin ? (
                            <div className="confirm-actions">
                              {onConfirmProposedPin ? (
                                <button
                                  type="button"
                                  className="sug-chip font-semibold"
                                  disabled={isBusy}
                                  onClick={() => onConfirmProposedPin(turn.proposedPin!)}
                                >
                                  {messages.atlas.proposedPinConfirmBtn}
                                </button>
                              ) : null}
                              {onDismissProposedPin ? (
                                <button
                                  type="button"
                                  className="sug-chip"
                                  disabled={isBusy}
                                  onClick={() => onDismissProposedPin()}
                                >
                                  {messages.atlas.proposedPinDismissBtn}
                                </button>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                      ) : null}

                      {turn.importPreview ? (
                        <div className="import-preview-card">
                          <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                            <span>
                              {messages.atlas.importPreviewTitle}: {turn.importPreview.group_name}
                            </span>
                            <span className="num text-[var(--pass)]">
                              {turn.importPreview.valid_count} valid
                            </span>
                          </div>
                          {turn.importPreview.sample_plots.length > 0 &&
                          turn.importPreview.bounds ? (
                            <svg
                              viewBox="0 0 180 72"
                              className="mini-plot-svg"
                              aria-label="Uploaded plot locations preview"
                            >
                              {turn.importPreview.sample_plots.map((pt, idx) => {
                                if (
                                  typeof pt.lat !== "number" ||
                                  typeof pt.lon !== "number"
                                ) {
                                  return null;
                                }
                                const b = turn.importPreview!.bounds!;
                                const lonSpan = Math.max(0.01, b.max_lon - b.min_lon);
                                const latSpan = Math.max(0.01, b.max_lat - b.min_lat);
                                const x =
                                  14 + ((pt.lon - b.min_lon) / lonSpan) * 152;
                                const y =
                                  60 - ((pt.lat - b.min_lat) / latSpan) * 48;
                                return (
                                  <circle
                                    key={`${pt.plot_ref}-${idx}`}
                                    cx={x}
                                    cy={y}
                                    r={4.5}
                                    fill="#14532D"
                                    stroke="#FFFFFF"
                                    strokeWidth={1.5}
                                  />
                                );
                              })}
                            </svg>
                          ) : null}
                          {turn.importPreview.rejected_count > 0 ? (
                            <div className="rejected-list">
                              <b className="text-xs text-[var(--block)]">
                                {messages.atlas.importRejectedHeading} (
                                {turn.importPreview.rejected_count})
                              </b>
                              <ul>
                                {turn.importPreview.rejected_rows
                                  .slice(0, 5)
                                  .map((row, idx) => (
                                    <li key={`${row.file}-${row.row}-${idx}`}>
                                      Row {row.row}
                                      {row.plot_ref ? ` (${row.plot_ref})` : ""}:{" "}
                                      {row.reason}
                                    </li>
                                  ))}
                              </ul>
                            </div>
                          ) : null}
                        </div>
                      ) : null}

                      {turn.importSummary ? (
                        <div className="confirm-card">
                          <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                            <span>
                              {messages.atlas.importSummaryTitle}:{" "}
                              {turn.importSummary.group_name}
                            </span>
                            <span className="num">
                              {turn.importSummary.imported_count} plots
                            </span>
                          </div>
                          <div className="crc-stats">
                            <span className="crc-stat">
                              Ready: {turn.importSummary.green_count}
                            </span>
                            <span className="crc-stat">
                              Review: {turn.importSummary.amber_count}
                            </span>
                            <span className="crc-stat">
                              Not ready: {turn.importSummary.red_count}
                            </span>
                          </div>
                        </div>
                      ) : null}

                      {turn.draftPlotsReview ? (
                        <div className="confirm-card">
                          <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                            <span>{messages.atlas.draftReviewTitle}</span>
                            <span className="num">
                              {turn.draftPlotsReview.plot_count} plots
                            </span>
                          </div>
                          <p className="text-xs text-[var(--ink-2)]">
                            {messages.atlas.draftReviewHint}
                          </p>
                        </div>
                      ) : null}

                      {turn.confirmationCard ? (
                        <div
                          className={`confirm-card ${turn.confirmationCard.destructive ? "destructive" : ""}`.trim()}
                          role="region"
                          aria-label={turn.confirmationCard.title}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <b className="text-xs">{turn.confirmationCard.title}</b>
                            {turn.confirmationCard.status !== "pending" ? (
                              <Chip
                                variant={
                                  turn.confirmationCard.status === "confirmed"
                                    ? "pass"
                                    : "review"
                                }
                              >
                                {turn.confirmationCard.status === "confirmed"
                                  ? messages.atlas.confirmedBadge
                                  : messages.atlas.cancelledBadge}
                              </Chip>
                            ) : null}
                          </div>
                          <p className="text-xs text-[var(--ink-2)]">
                            {turn.confirmationCard.summary}
                          </p>
                          {turn.confirmationCard.details.length > 0 ? (
                            <ul className="m-0 list-disc pl-4 text-xs text-[var(--ink-2)]">
                              {turn.confirmationCard.details.map((detail, idx) => (
                                <li key={idx}>{detail}</li>
                              ))}
                            </ul>
                          ) : null}
                          {turn.confirmationCard.status === "pending" ? (
                            <div className="confirm-actions">
                              <button
                                type="button"
                                className="sug-chip font-semibold"
                                disabled={isBusy}
                                onClick={() =>
                                  handleConfirmationDecision(
                                    turn.confirmationCard!,
                                    "yes",
                                  )
                                }
                              >
                                {messages.atlas.confirmYes}
                              </button>
                              <button
                                type="button"
                                className="sug-chip"
                                disabled={isBusy}
                                onClick={() =>
                                  handleConfirmationDecision(
                                    turn.confirmationCard!,
                                    "no",
                                  )
                                }
                              >
                                {messages.atlas.confirmNo}
                              </button>
                            </div>
                          ) : null}
                        </div>
                      ) : null}

                      {matchedPlots.length > 0 ? (
                        <div className="grid gap-2">
                          {matchedPlots.map((plot) => (
                            <button
                              key={plot.plot_id}
                              type="button"
                              onClick={() => onSelectPlot?.(plot)}
                              className="act-card w-full border-0 text-left"
                            >
                              <div className="ah">
                                <span className="flex-1">
                                  {plot.plot_ref}
                                  {plot.admin_unit ? ` (${plot.admin_unit})` : ""}
                                </span>
                                <Chip
                                  variant={
                                    plot.verdict === "GREEN"
                                      ? "pass"
                                      : plot.verdict === "AMBER"
                                        ? "review"
                                        : "block"
                                  }
                                >
                                  {plot.verdict}
                                </Chip>
                              </div>
                            </button>
                          ))}
                        </div>
                      ) : null}

                      {citations.length > 0 ? (
                        <div className="flex flex-wrap gap-1.5">
                          {citations.slice(0, 3).map((cit, idx) => (
                            <span key={idx} className="src">
                              <BookOpen size={13} weight="light" aria-hidden="true" />
                              <span>
                                {cit.doc_source} ({cit.section_ref})
                              </span>
                            </span>
                          ))}
                        </div>
                      ) : null}

                      {turnSuggestions.length > 0 ? (
                        <div className="sug-chips" aria-label="Suggested follow-ups">
                          {turnSuggestions.map((sug) => (
                            <button
                              key={sug}
                              type="button"
                              className="sug-chip"
                              disabled={isBusy}
                              onClick={() => void sendTurn({ text: sug })}
                            >
                              <Sparkle size={13} weight="light" aria-hidden="true" />
                              <span>{sug}</span>
                            </button>
                          ))}
                        </div>
                      ) : null}

                      {toolTrace.length > 0 ? (
                        <details className="trace">
                          <summary>
                            <span>
                              See how {BRAND.assistantName} checked this (
                              {toolTrace.length} steps)
                            </span>
                            <CaretDown
                              size={15}
                              weight="light"
                              className="trace-chevron"
                              aria-hidden="true"
                            />
                          </summary>
                          <ol>
                            {toolTrace.map((step, idx) => (
                              <li key={`${step.step_id || "step"}-${idx}`}>
                                <b>{getToolLabel(step.tool, lang)}</b>
                                {step.summary ? ` - ${step.summary}` : ""}
                              </li>
                            ))}
                          </ol>
                        </details>
                      ) : null}
                    </div>
                  </div>
                );
              })}

              {isBusy ? (
                <div className="msg ai">
                  <span className="mt-1">
                    <AssistantOrb size="xs" state="thinking" />
                  </span>
                  <div className="body">
                    <div className="steps-live" aria-live="polite">
                      {liveSteps.length > 0 ? (
                        liveSteps.map((step, idx) => (
                          <div
                            key={`${step.step_id || "live"}-${idx}`}
                            className={`step-chip ${step.state === "done" ? "done" : ""}`.trim()}
                          >
                            {step.state === "done" ? (
                              <CheckCircle
                                size={15}
                                weight="fill"
                                className="ph-fill shrink-0"
                                aria-hidden="true"
                              />
                            ) : (
                              <span className="spin" aria-hidden="true" />
                            )}
                            <span>
                              {lang === "en" && step.label
                                ? step.label
                                : getToolLabel(step.tool, lang)}
                            </span>
                          </div>
                        ))
                      ) : (
                        <div className="step-chip">
                          <span className="spin" aria-hidden="true" />
                          <span>{messages.atlas.streamingStatusFallback}</span>
                        </div>
                      )}
                    </div>
                    {streamingText ? (
                      <FormattedReplyText text={streamingText} />
                    ) : (
                      <div className="typing" aria-hidden="true">
                        <i />
                        <i />
                        <i />
                      </div>
                    )}
                  </div>
                </div>
              ) : null}
            </>
          )}
        </div>

        <div
          className="at-foot"
          onDragEnter={handleDragEnter}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          {isDragging ? (
            <div className="small mb-2 font-medium text-[var(--forest-3)]">
              {messages.atlas.dropFileHint}
            </div>
          ) : null}

          {attachedFiles.length > 0 ? (
            <div className="mb-2 flex flex-wrap items-center gap-1.5">
              {attachedFiles.map((file, idx) => (
                <Chip
                  key={`${file.name}-${idx}`}
                  icon={<Paperclip size={14} weight="light" />}
                  className="max-w-full"
                >
                  <span className="truncate">{file.name}</span>
                  <span className="num text-[var(--muted)]">
                    {formatAttachmentSize(file.size)}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setAttachedFiles((prev) => prev.filter((_, i) => i !== idx))
                    }
                    aria-label={`Remove ${file.name}`}
                    className="ml-1 inline-flex items-center border-0 bg-transparent p-0 text-[var(--ink)]"
                  >
                    <X size={13} weight="light" aria-hidden="true" />
                  </button>
                </Chip>
              ))}
            </div>
          ) : null}

          {localError ? (
            <div
              role="alert"
              className="mb-2 flex items-center gap-1.5 rounded-[10px] bg-[var(--block-bg)] px-3 py-2 text-xs text-[var(--block)]"
            >
              <WarningCircle size={15} weight="fill" aria-hidden="true" />
              <span>{localError}</span>
            </div>
          ) : null}

          {focusedPlot ? (
            <div className="plot-ctx-pill" role="status">
              <span className={`dot ${focusedPlot.status}`} aria-hidden="true" />
              <span className="truncate">
                {interpolate(messages.atlas.askingAboutPlot, {
                  plot: focusedPlot.plotRef,
                })}
              </span>
              {onClearFocusedPlot ? (
                <button
                  type="button"
                  onClick={onClearFocusedPlot}
                  aria-label={messages.atlas.clearPlotFocus}
                  title={messages.atlas.clearPlotFocus}
                >
                  <X size={13} weight="bold" aria-hidden="true" />
                </button>
              ) : null}
            </div>
          ) : null}

          <form className="composer" onSubmit={handleFormSubmit}>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept={
                activeTab === "watch"
                  ? "image/jpeg,image/png,image/webp,application/pdf,audio/webm,audio/mp4,audio/wav,.csv,.geojson,.json,.kml"
                  : "image/jpeg,image/png,image/webp,application/pdf,audio/webm,audio/mp4,audio/wav"
              }
              className="hidden"
              onChange={(event) => {
                attachValidatedFiles(event.target.files);
                event.target.value = "";
              }}
            />

            <button
              ref={attachBtnRef}
              type="button"
              className="icon-btn"
              title="Attach a photo of your deed or permit, or a file"
              aria-label="Attach"
              aria-expanded={attachMenuOpen}
              onClick={() => setAttachMenuOpen((prev) => !prev)}
            >
              <Paperclip size={19} weight="light" aria-hidden="true" />
            </button>

            <textarea
              ref={textareaRef}
              rows={1}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              placeholder={`Ask ${BRAND.assistantName} anything...`}
              aria-label={`Ask ${BRAND.assistantName}`}
            />

            <button
              type="button"
              className="icon-btn"
              disabled={isBusy}
              aria-label={`Talk to ${BRAND.assistantName}`}
              onClick={() => void startVoiceOverlay()}
            >
              <Microphone size={19} weight="light" aria-hidden="true" />
            </button>

            <button
              type="submit"
              className="icon-btn send"
              disabled={isBusy || (!inputText.trim() && attachedFiles.length === 0)}
              aria-label="Send"
            >
              <ArrowUp size={18} weight="regular" aria-hidden="true" />
            </button>
          </form>

          <div className="at-note">
            {BRAND.assistantName} can make mistakes. Check what it fills in before
            you continue.
          </div>
        </div>

        {/* Earlier chats drawer */}
        <div
          className={`hist ${historyOpen ? "on" : ""}`.trim()}
          aria-hidden={!historyOpen}
          inert={!historyOpen}
        >
          <div className="flex items-center gap-2 px-1.5 pb-2.5 pt-1">
            <b>Earlier chats</b>
            <DesignOnlyBadge />
          </div>
          {SAMPLE_EARLIER_CHATS.map((item) => (
            <button
              key={item.title}
              type="button"
              onClick={() => {
                setHistoryOpen(false);
                showToast("Earlier chats list is design only for now", "info");
              }}
            >
              <b>{item.title}</b>
              <small>{item.meta}</small>
            </button>
          ))}
        </div>

        {/* Live voice overlay */}
        <div
          className={`voice ${voiceOpen ? "on" : ""}`.trim()}
          aria-hidden={!voiceOpen}
          inert={!voiceOpen}
        >
          <span className="vs">
            {voiceStatus === "listening" ? (
              <>
                <span style={{ color: "#E24B3B", display: "inline-flex" }}>
                  <Circle size={10} weight="fill" aria-hidden="true" />
                </span>
                <span>{messages.atlas.voiceListening}</span>
                <span className="num text-[var(--muted)]">
                  {formatElapsedSeconds(voiceElapsedSec)}
                </span>
              </>
            ) : voiceStatus === "thinking" ? (
              <span>{messages.atlas.voiceThinking}</span>
            ) : (
              <span>{messages.atlas.voicePaused}</span>
            )}
          </span>

          <AssistantOrb
            size="xl"
            state={
              voiceStatus === "listening"
                ? "listening"
                : voiceStatus === "thinking"
                  ? "thinking"
                  : "idle"
            }
          />

          <div
            ref={micMeterRef}
            className={`voice-meter ${voiceStatus === "listening" && micActive ? "on" : ""}`.trim()}
            aria-hidden="true"
          >
            <span />
            <span />
            <span />
            <span />
            <span />
          </div>

          <div className="vt">{voiceTranscript}</div>

          <div className="vb">
            <button
              type="button"
              className="icon-btn"
              aria-label={messages.atlas.voiceCancelLabel}
              title={messages.atlas.voiceCancelLabel}
              onClick={handleCloseVoiceOverlay}
            >
              <X size={24} weight="light" aria-hidden="true" />
            </button>
            <button
              type="button"
              className={`voice-send ${voiceStatus === "listening" ? "rec" : ""}`.trim()}
              disabled={voiceStatus === "thinking"}
              onClick={handleToggleVoiceOverlayMic}
            >
              <Microphone size={20} weight="fill" aria-hidden="true" />
              <span>
                {voiceStatus === "listening"
                  ? messages.atlas.voiceTapToStopSend
                  : messages.atlas.voiceTapToStart}
              </span>
            </button>
          </div>
        </div>
      </section>

      <PopoverMenu
        open={attachMenuOpen}
        anchorRef={attachBtnRef}
        onClose={() => setAttachMenuOpen(false)}
        side="top-left"
        ariaLabel="Attachment options"
      >
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            setAttachMenuOpen(false);
            setCameraOpen(true);
          }}
        >
          <Camera size={18} weight="light" aria-hidden="true" />
          <span>{messages.atlas.attachPhotoBtn}</span>
        </button>
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            setAttachMenuOpen(false);
            fileInputRef.current?.click();
          }}
        >
          <FolderOpen size={18} weight="light" aria-hidden="true" />
          <span>{messages.atlas.attachFileBtn}</span>
        </button>
      </PopoverMenu>

      <CameraCaptureModal
        open={cameraOpen}
        onClose={() => setCameraOpen(false)}
        onCapture={(file) => {
          setCameraOpen(false);
          attachValidatedFiles([file]);
        }}
        onFallbackFileSelect={() => {
          fileInputRef.current?.click();
        }}
        fileNamePrefix="deed-photo"
        labels={messages.camera}
      />
    </>
  );
}

export default AssistantPanel;
