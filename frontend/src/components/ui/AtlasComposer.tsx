"use client";

import { useEffect, useRef, useState } from "react";
import {
  Camera,
  FolderOpen,
  Mic,
  MicOff,
  Paperclip,
  SendHorizontal,
  ShieldAlert,
  X,
} from "lucide-react";
import CameraCaptureModal, { type CameraCaptureLabels } from "@/components/ui/CameraCaptureModal";
import {
  formatAttachmentSize,
  getSpeechRecognitionLang,
  validateComposerAttachment,
} from "@/lib/atlasFormatting";
import type { LanguageCode } from "@/lib/api";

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

export interface AtlasComposerLabels {
  inputPlaceholder: string;
  sendBtn: string;
  askingBtn: string;
  speakBtn: string;
  stopSpeakBtn: string;
  listeningLiveNote: string;
  recordingNote: string;
  micDenied: string;
  dropFileHint: string;
  attachPhotoBtn: string;
  attachFileBtn: string;
  removeAttachmentLabel: string;
  composerDisclaimer: string;
  attachmentEmpty: string;
  attachmentTooLarge: string;
  attachmentUnsupported: string;
  fileInputAriaLabel: string;
}

interface AtlasComposerProps {
  language: LanguageCode;
  isBusy: boolean;
  isOffline?: boolean;
  offlineMessage?: string;
  labels: AtlasComposerLabels;
  cameraLabels?: Partial<CameraCaptureLabels>;
  value: string;
  onChange: (nextValue: string) => void;
  onSubmit: (payload: { text: string; attachment: File | null }) => Promise<boolean> | boolean;
  onSendAudio: (blob: Blob, mimeType: string) => Promise<void> | void;
  allowAttachments?: boolean;
  compact?: boolean;
}

function getSpeechRecognitionCtor(): BrowserSpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    SpeechRecognition?: BrowserSpeechRecognitionCtor;
    webkitSpeechRecognition?: BrowserSpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

export default function AtlasComposer({
  language,
  isBusy,
  isOffline = false,
  offlineMessage,
  labels,
  cameraLabels,
  value,
  onChange,
  onSubmit,
  onSendAudio,
  allowAttachments = true,
  compact = false,
}: AtlasComposerProps) {
  const [attachedFile, setAttachedFile] = useState<File | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [isListeningSpeech, setIsListeningSpeech] = useState(false);
  const [isRecordingAudio, setIsRecordingAudio] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragCounterRef = useRef(0);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const speechBaseTextRef = useRef("");
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(120, Math.max(44, el.scrollHeight))}px`;
  }, [value]);

  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {
          // Ignore abort errors on unmount.
        }
        recognitionRef.current = null;
      }
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        try {
          recorderRef.current.onstop = null;
          recorderRef.current.onerror = null;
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

  function attachValidatedFile(file: File | null | undefined) {
    if (!file || !allowAttachments) return;
    const verdict = validateComposerAttachment({
      name: file.name,
      size: file.size,
      type: file.type,
    });
    if (!verdict.ok) {
      if (verdict.code === "empty") setLocalError(labels.attachmentEmpty);
      else if (verdict.code === "too_large") setLocalError(labels.attachmentTooLarge);
      else setLocalError(labels.attachmentUnsupported);
      return;
    }
    setLocalError(null);
    setAttachedFile(file);
  }

  function handleFileInputChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    attachValidatedFile(file);
  }

  function handlePaste(event: React.ClipboardEvent<HTMLTextAreaElement>) {
    if (!allowAttachments) return;
    const files = event.clipboardData?.files;
    if (files && files.length > 0) {
      event.preventDefault();
      attachValidatedFile(files[0]);
      return;
    }
    const items = event.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item.kind === "file") {
        const file = item.getAsFile();
        if (file) {
          event.preventDefault();
          attachValidatedFile(file);
          break;
        }
      }
    }
  }

  function handleDragEnter(event: React.DragEvent<HTMLDivElement>) {
    if (!allowAttachments) return;
    event.preventDefault();
    dragCounterRef.current += 1;
    setIsDragging(true);
  }

  function handleDragOver(event: React.DragEvent<HTMLDivElement>) {
    if (!allowAttachments) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  }

  function handleDragLeave(event: React.DragEvent<HTMLDivElement>) {
    if (!allowAttachments) return;
    event.preventDefault();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setIsDragging(false);
    }
  }

  function handleDrop(event: React.DragEvent<HTMLDivElement>) {
    if (!allowAttachments) return;
    event.preventDefault();
    dragCounterRef.current = 0;
    setIsDragging(false);
    const file = event.dataTransfer.files?.[0];
    attachValidatedFile(file);
  }

  async function submitComposer() {
    const trimmed = value.trim();
    if (!trimmed && !attachedFile) return;
    if (isBusy) return;
    if (isOffline && offlineMessage) {
      setLocalError(offlineMessage);
      return;
    }
    if (isListeningSpeech && recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // Ignore stop errors.
      }
      setIsListeningSpeech(false);
    }

    setLocalError(null);
    const pendingFile = attachedFile;
    const ok = await onSubmit({ text: trimmed, attachment: pendingFile });
    if (ok) {
      onChange("");
      setAttachedFile(null);
    }
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submitComposer();
    }
  }

  async function handleToggleMic() {
    if (isListeningSpeech) {
      try {
        recognitionRef.current?.stop();
      } catch {
        // Ignore stop error.
      }
      setIsListeningSpeech(false);
      return;
    }

    if (isRecordingAudio) {
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        recorderRef.current.stop();
      }
      return;
    }

    if (isOffline && offlineMessage) {
      setLocalError(offlineMessage);
      return;
    }

    setLocalError(null);
    const SpeechCtor = getSpeechRecognitionCtor();
    if (SpeechCtor) {
      try {
        const recognition = new SpeechCtor();
        recognition.lang = getSpeechRecognitionLang(language);
        recognition.continuous = true;
        recognition.interimResults = true;
        speechBaseTextRef.current = value.trim();

        recognition.onresult = (event: BrowserSpeechRecognitionEvent) => {
          const segments: string[] = [];
          for (let i = 0; i < event.results.length; i += 1) {
            const phrase = event.results[i]?.[0]?.transcript?.trim();
            if (phrase) segments.push(phrase);
          }
          const combined = [speechBaseTextRef.current, segments.join(" ")]
            .filter(Boolean)
            .join(" ");
          onChange(combined);
        };

        recognition.onerror = (event: BrowserSpeechRecognitionErrorEvent) => {
          setIsListeningSpeech(false);
          recognitionRef.current = null;
          if (event.error === "not-allowed" || event.error === "service-not-allowed") {
            setLocalError(labels.micDenied);
          }
        };

        recognition.onend = () => {
          setIsListeningSpeech(false);
          recognitionRef.current = null;
        };

        recognitionRef.current = recognition;
        recognition.start();
        setIsListeningSpeech(true);
        return;
      } catch {
        recognitionRef.current = null;
        setIsListeningSpeech(false);
      }
    }

    // Fallback: RAM-only MediaRecorder uploaded to /api/v1/atlas/assist
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      setLocalError(labels.micDenied);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      audioChunksRef.current = [];

      const preferredTypes = ["audio/webm", "audio/mp4", "audio/wav"];
      const supported = preferredTypes.find((t) => MediaRecorder.isTypeSupported(t)) || "";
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
        setIsRecordingAudio(false);
        const finalMime = (recorder.mimeType || supported || "audio/webm").split(";")[0];
        const audioBlob = new Blob(audioChunksRef.current, { type: finalMime });
        audioChunksRef.current = [];
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        if (audioBlob.size > 0) {
          void onSendAudio(audioBlob, finalMime);
        }
      };
      recorder.onerror = () => {
        setIsRecordingAudio(false);
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        setLocalError(labels.micDenied);
      };

      recorder.start();
      setIsRecordingAudio(true);
    } catch {
      setIsRecordingAudio(false);
      setLocalError(labels.micDenied);
    }
  }

  const micActive = isListeningSpeech || isRecordingAudio;
  const canSend = !isBusy && (Boolean(value.trim()) || Boolean(attachedFile));

  return (
    <div className="flex w-full min-w-0 flex-col gap-2">
      {allowAttachments && (
        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,application/pdf"
          disabled={isBusy}
          onChange={handleFileInputChange}
          className="sr-only"
          aria-label={labels.fileInputAriaLabel}
        />
      )}

      <div
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`flex w-full min-w-0 flex-col gap-2.5 rounded-[8px] border p-2.5 transition-colors ${
          isDragging
            ? "border-atlas bg-atlas-soft"
            : "border-border-strong bg-surface"
        }`}
      >
        {isDragging && (
          <p className="px-1 text-xs font-medium text-atlas">{labels.dropFileHint}</p>
        )}

        {attachedFile && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex max-w-full items-center gap-2 rounded-[6px] border border-border bg-surface-subtle px-2.5 py-1.5 text-xs text-ink-primary">
              <Paperclip className="h-3.5 w-3.5 shrink-0 text-atlas" aria-hidden="true" />
              <span className="truncate font-medium">{attachedFile.name}</span>
              <span className="shrink-0 tabular-nums text-ink-muted">
                {formatAttachmentSize(attachedFile.size)}
              </span>
              <button
                type="button"
                onClick={() => setAttachedFile(null)}
                aria-label={labels.removeAttachmentLabel}
                className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center rounded text-ink-secondary hover:bg-surface hover:text-ink-primary"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </span>
          </div>
        )}

        <textarea
          ref={textareaRef}
          rows={1}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          placeholder={labels.inputPlaceholder}
          aria-label={labels.inputPlaceholder}
          className="max-h-[120px] min-h-[44px] w-full resize-none bg-transparent px-1.5 py-2 text-[15px] leading-[22px] text-ink-primary placeholder:text-ink-muted focus:outline-none sm:text-sm"
        />

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                void handleToggleMic();
              }}
              disabled={isBusy}
              aria-pressed={micActive}
              className={`inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-[6px] border px-3 text-xs font-medium transition-colors disabled:opacity-60 ${
                micActive
                  ? "border-block-border bg-block-bg text-block-ink"
                  : "border-border-strong bg-surface text-ink-primary hover:bg-surface-subtle"
              }`}
            >
              {micActive ? (
                <MicOff className="h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <Mic className="h-4 w-4 shrink-0 text-atlas" aria-hidden="true" />
              )}
              <span>{micActive ? labels.stopSpeakBtn : labels.speakBtn}</span>
            </button>

            {allowAttachments && (
              <>
                <button
                  type="button"
                  onClick={() => setCameraOpen(true)}
                  disabled={isBusy}
                  aria-label={labels.attachPhotoBtn}
                  title={labels.attachPhotoBtn}
                  className="inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-[6px] border border-border-strong bg-surface px-3 text-xs font-medium text-ink-primary transition-colors hover:bg-surface-subtle disabled:opacity-60"
                >
                  <Camera className="h-4 w-4 shrink-0 text-atlas" aria-hidden="true" />
                  {!compact && <span>{labels.attachPhotoBtn}</span>}
                </button>

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isBusy}
                  aria-label={labels.attachFileBtn}
                  title={labels.attachFileBtn}
                  className="inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-[6px] border border-border-strong bg-surface px-3 text-xs font-medium text-ink-primary transition-colors hover:bg-surface-subtle disabled:opacity-60"
                >
                  <FolderOpen className="h-4 w-4 shrink-0 text-brand" aria-hidden="true" />
                  {!compact && <span>{labels.attachFileBtn}</span>}
                </button>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              void submitComposer();
            }}
            disabled={!canSend}
            className="inline-flex min-h-[48px] shrink-0 items-center justify-center gap-2 rounded-[6px] bg-brand px-4 text-sm font-medium text-white transition-colors hover:bg-brand-hover disabled:opacity-60"
          >
            <SendHorizontal className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{isBusy ? labels.askingBtn : labels.sendBtn}</span>
          </button>
        </div>
      </div>

      {micActive && (
        <p className="text-xs font-medium text-atlas" aria-live="polite">
          {isListeningSpeech ? labels.listeningLiveNote : labels.recordingNote}
        </p>
      )}

      {localError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-[6px] border border-block-border bg-block-bg px-3 py-2 text-xs leading-[18px] text-block-ink"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{localError}</span>
        </div>
      )}

      <p className="text-[11px] leading-[16px] text-ink-muted">{labels.composerDisclaimer}</p>

      {allowAttachments && (
        <CameraCaptureModal
          open={cameraOpen}
          onClose={() => setCameraOpen(false)}
          onCapture={(file) => {
            setCameraOpen(false);
            attachValidatedFile(file);
          }}
          onFallbackFileSelect={() => {
            fileInputRef.current?.click();
          }}
          fileNamePrefix="deed-photo"
          labels={cameraLabels}
        />
      )}
    </div>
  );
}
