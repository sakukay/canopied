"use client";

import { useEffect, useRef, useState } from "react";
import {
  BookOpen,
  ChevronDown,
  ChevronUp,
  FileCheck2,
  Mic,
  MicOff,
  ShieldAlert,
  Sparkles,
  X,
} from "lucide-react";
import MediaCaptureButtons from "@/components/ui/MediaCaptureButtons";
import { BRAND } from "@/config/brand";
import {
  ApiError,
  assistWithAtlas,
  type AtlasAssistResponse,
  type LanguageCode,
} from "@/lib/api";
import { getMessages, interpolate } from "@/lib/i18n";

interface AtlasSpeakSnapBarProps {
  language: LanguageCode;
  isOffline: boolean;
  screenContext: Record<string, unknown>;
  onDeedFileSelected: (file: File) => void;
  onOpenGuide: () => void;
  onResponse: (response: AtlasAssistResponse) => void;
}

export default function AtlasSpeakSnapBar({
  language,
  isOffline,
  screenContext,
  onDeedFileSelected,
  onOpenGuide,
  onResponse,
}: AtlasSpeakSnapBarProps) {
  const m = getMessages(language);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [recording, setRecording] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [reply, setReply] = useState<AtlasAssistResponse | null>(null);
  const [traceOpen, setTraceOpen] = useState(false);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  useEffect(() => {
    return () => {
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        try {
          recorderRef.current.stop();
        } catch {
          // Ignore stop errors on unmount.
        }
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }
    };
  }, []);

  async function submitTextQuery(rawText: string) {
    const trimmed = rawText.trim();
    if (!trimmed) return;
    if (isOffline) {
      setErrorMsg(interpolate(m.atlas.offlineNote, { assistant: BRAND.assistantName }));
      return;
    }

    setErrorMsg(null);
    setLoading(true);
    setTraceOpen(false);
    try {
      const res = await assistWithAtlas({
        message: trimmed,
        activeTab: "check",
        language,
        screenContext,
      });
      setReply(res);
      onResponse(res);
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMsg(err.detail);
      } else if (err instanceof Error) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg("Could not reach assistant. Please try again.");
      }
    } finally {
      setLoading(false);
    }
  }

  async function submitVoiceBlob(blob: Blob, mimeType: string) {
    if (isOffline) {
      setErrorMsg(interpolate(m.atlas.offlineNote, { assistant: BRAND.assistantName }));
      return;
    }
    setErrorMsg(null);
    setLoading(true);
    setTraceOpen(false);
    try {
      const ext = mimeType.includes("mp4") ? "mp4" : mimeType.includes("wav") ? "wav" : "webm";
      const res = await assistWithAtlas({
        message: query.trim() || null,
        activeTab: "check",
        language,
        screenContext,
        audioFile: blob,
        audioFileName: `voice-note.${ext}`,
      });
      setReply(res);
      onResponse(res);
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMsg(err.detail);
      } else if (err instanceof Error) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg(m.atlas.micDenied);
      }
    } finally {
      setLoading(false);
    }
  }

  async function handleToggleRecording() {
    if (recording) {
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        recorderRef.current.stop();
      }
      return;
    }

    if (isOffline) {
      setErrorMsg(interpolate(m.atlas.offlineNote, { assistant: BRAND.assistantName }));
      return;
    }

    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      setErrorMsg(m.atlas.micDenied);
      return;
    }

    setErrorMsg(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];

      const preferredTypes = ["audio/webm", "audio/mp4", "audio/wav"];
      const supported = preferredTypes.find((t) => MediaRecorder.isTypeSupported(t)) || "";
      const recorder = supported
        ? new MediaRecorder(stream, { mimeType: supported })
        : new MediaRecorder(stream);

      recorderRef.current = recorder;
      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };
      recorder.onstop = () => {
        setRecording(false);
        const finalMime = (recorder.mimeType || supported || "audio/webm").split(";")[0];
        const audioBlob = new Blob(chunksRef.current, { type: finalMime });
        chunksRef.current = [];
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        if (audioBlob.size > 0) {
          void submitVoiceBlob(audioBlob, finalMime);
        }
      };
      recorder.onerror = () => {
        setRecording(false);
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        setErrorMsg(m.atlas.micDenied);
      };

      recorder.start();
      setRecording(true);
    } catch {
      setRecording(false);
      setErrorMsg(m.atlas.micDenied);
    }
  }

  const chips = [
    { label: m.atlas.chipFamily, query: m.atlas.chipFamilyQuery },
    { label: m.atlas.chipVillage, query: m.atlas.chipVillageQuery },
    { label: m.atlas.chipFourHa, query: m.atlas.chipFourHaQuery },
  ];

  return (
    <section
      aria-label={`${BRAND.assistantName} Speak or Snap bar`}
      className="flex w-full min-w-0 flex-col gap-3 rounded-[8px] border border-border bg-surface p-4"
    >
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[6px] bg-atlas-soft text-atlas">
            <Sparkles className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="flex flex-col gap-0.5">
            <h2 className="text-[15px] font-semibold text-ink-primary">
              {interpolate(m.atlas.speakSnapTitle, { assistant: BRAND.assistantName })}
            </h2>
            <p className="text-xs leading-[18px] text-ink-secondary">
              {m.atlas.speakSnapSubtitle}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              void handleToggleRecording();
            }}
            disabled={loading}
            aria-pressed={recording}
            className={`inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[6px] border px-4 text-sm font-medium transition-colors disabled:opacity-60 ${
              recording
                ? "border-block-border bg-block-bg text-block-ink"
                : "border-border-strong bg-surface text-ink-primary hover:bg-surface-subtle"
            }`}
          >
            {recording ? (
              <MicOff className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Mic className="h-4 w-4 text-atlas" aria-hidden="true" />
            )}
            <span>{recording ? m.atlas.stopSpeakBtn : m.atlas.speakBtn}</span>
          </button>

          <MediaCaptureButtons
            variant="atlas"
            accept="image/jpeg,image/png,image/webp,application/pdf"
            takePhotoLabel={m.check.takePhotoBtn}
            chooseFileLabel={m.check.chooseFileGalleryBtn}
            fileInputAriaLabel={m.check.deedTitle}
            fileNamePrefix="deed-photo"
            cameraLabels={m.camera}
            onFileSelected={onDeedFileSelected}
          />

          <button
            type="button"
            onClick={onOpenGuide}
            className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[6px] border border-border-strong bg-surface px-4 text-sm font-medium text-ink-primary transition-colors hover:bg-surface-subtle"
          >
            <BookOpen className="h-4 w-4 text-brand" aria-hidden="true" />
            <span>{m.check.fieldGuideBtn}</span>
          </button>
        </div>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submitTextQuery(query);
        }}
        className="flex w-full min-w-0 flex-col gap-2 sm:flex-row"
      >
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={m.atlas.inputPlaceholder}
          aria-label={interpolate(m.atlas.speakSnapTitle, { assistant: BRAND.assistantName })}
          className="min-h-[48px] w-full min-w-0 flex-1 rounded-[6px] border border-border bg-surface px-3 text-[15px] text-ink-primary focus:border-border-strong focus:outline-none sm:text-sm"
        />
        <button
          type="submit"
          disabled={loading || !query.trim()}
          className="inline-flex min-h-[48px] shrink-0 items-center justify-center gap-2 rounded-[6px] bg-brand px-4 text-sm font-medium text-white transition-colors hover:bg-brand-hover disabled:opacity-60"
        >
          <Sparkles className="h-4 w-4" aria-hidden="true" />
          <span>
            {loading
              ? m.atlas.askingBtn
              : interpolate(m.atlas.askBtn, { assistant: BRAND.assistantName })}
          </span>
        </button>
      </form>

      <div className="flex flex-wrap gap-2">
        {chips.map((chip) => (
          <button
            key={chip.label}
            type="button"
            disabled={loading}
            onClick={() => {
              setQuery(chip.query);
              void submitTextQuery(chip.query);
            }}
            className="min-h-[48px] rounded-[6px] border border-border bg-surface-subtle px-3 text-xs font-medium text-ink-primary hover:border-border-strong disabled:opacity-60"
          >
            {chip.label}
          </button>
        ))}
      </div>

      {recording && (
        <p className="text-xs font-medium text-atlas" aria-live="polite">
          {m.atlas.recordingNote}
        </p>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-[6px] border border-block-border bg-block-bg px-3 py-2.5 text-xs leading-[18px] text-block-ink"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      )}

      {loading && (
        <div
          aria-live="polite"
          className="flex flex-col gap-2 rounded-[6px] border border-border bg-surface-subtle p-3.5"
        >
          <div className="h-4 w-48 animate-pulse rounded bg-border" />
          <div className="h-3 w-full animate-pulse rounded bg-border" />
        </div>
      )}

      {reply && !loading && (
        <div
          className={`flex flex-col gap-3 rounded-[8px] border p-3.5 ${
            reply.blocked
              ? "border-block-border bg-block-bg text-block-ink"
              : "border-border bg-surface-subtle text-ink-primary"
          }`}
        >
          <div className="flex min-w-0 items-start justify-between gap-2">
            <div className="flex min-w-0 items-start gap-2 text-sm leading-6">
              {reply.blocked && (
                <ShieldAlert className="mt-1 h-4 w-4 shrink-0 text-block-ink" aria-hidden="true" />
              )}
              <p className="min-w-0 break-words">{reply.reply_text}</p>
            </div>
            <button
              type="button"
              onClick={() => setReply(null)}
              aria-label={m.atlas.dismissLabel}
              className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center rounded-[6px] border border-border bg-surface text-ink-secondary hover:border-border-strong"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {reply.rc123_checklist && (
            <div className="rounded-[6px] border border-review-border bg-review-bg p-3 text-xs text-review-ink">
              <div className="flex items-center gap-1.5 font-semibold">
                <FileCheck2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  {interpolate(m.atlas.rc123ReadyLabel, {
                    count: reply.rc123_checklist.checklist_items.length,
                  })}
                </span>
              </div>
              <p className="mt-1 leading-[18px] text-ink-secondary">
                {reply.rc123_checklist.subtitle}
              </p>
            </div>
          )}

          {reply.fix_card && !reply.rc123_checklist && (
            <div className="rounded-[6px] border border-border bg-surface p-3 text-xs">
              <span className="font-semibold text-ink-primary">
                {m.atlas.fixCardLabel}: {reply.fix_card.headline}
              </span>
              <ul className="mt-1.5 list-disc space-y-1 pl-4 text-ink-secondary">
                {reply.fix_card.steps.slice(0, 3).map((step, idx) => (
                  <li key={idx}>{step}</li>
                ))}
              </ul>
            </div>
          )}

          {reply.citations.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-semibold text-ink-primary">
                {m.atlas.citationsLabel}
              </span>
              <div className="grid gap-2 sm:grid-cols-2">
                {reply.citations.slice(0, 2).map((cit, idx) => (
                  <div
                    key={idx}
                    className="rounded-[6px] border border-border bg-surface p-2.5 text-xs"
                  >
                    <p className="font-semibold text-ink-primary">
                      {cit.doc_source} ({cit.section_ref})
                    </p>
                    <p className="mt-1 leading-[18px] text-ink-secondary">{cit.snippet}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {reply.tool_trace.length > 0 && (
            <div className="rounded-[6px] border border-border bg-surface">
              <button
                type="button"
                onClick={() => setTraceOpen((prev) => !prev)}
                aria-expanded={traceOpen}
                className="flex min-h-[48px] w-full items-center justify-between px-3 text-left text-xs font-medium text-ink-primary hover:bg-surface-subtle"
              >
                <span>
                  {interpolate(m.atlas.seeTrace, {
                    assistant: BRAND.assistantName,
                    count: reply.tool_trace.length,
                  })}
                </span>
                {traceOpen ? (
                  <ChevronUp className="h-4 w-4 text-ink-secondary" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-ink-secondary" aria-hidden="true" />
                )}
              </button>
              {traceOpen && (
                <div className="flex flex-col gap-1.5 border-t border-border p-3">
                  {reply.tool_trace.map((step, idx) => (
                    <div
                      key={idx}
                      className="rounded-[6px] border border-border bg-surface-subtle p-2 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-ink-primary">
                          L{step.level}: {step.title} ({step.tool})
                        </span>
                        <span className="tabular-nums text-ink-muted">
                          {step.latency_ms.toFixed(1)} ms
                        </span>
                      </div>
                      <p className="mt-0.5 text-ink-secondary">{step.summary}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
