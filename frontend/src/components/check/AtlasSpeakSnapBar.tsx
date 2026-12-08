"use client";

import { useRef, useState } from "react";
import { BookOpen, RotateCcw, ShieldAlert, Sparkles } from "lucide-react";
import AtlasComposer from "@/components/ui/AtlasComposer";
import AtlasMessageThread, {
  type AtlasChatTurn,
} from "@/components/ui/AtlasMessageThread";
import { BRAND } from "@/config/brand";
import {
  ApiError,
  assistWithAtlas,
  type AtlasAssistResponse,
  type LanguageCode,
} from "@/lib/api";
import { buildAtlasHistoryPayload } from "@/lib/atlasFormatting";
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
  const [turns, setTurns] = useState<AtlasChatTurn[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const seqRef = useRef(0);

  // Keep prop referenced if caller still passes quick deed callback
  void onDeedFileSelected;

  function nextTurnId(prefix: string): string {
    seqRef.current += 1;
    return `${prefix}-${seqRef.current}`;
  }

  async function submitTextOrAttachment({
    text,
    attachment,
  }: {
    text: string;
    attachment: File | null;
  }): Promise<boolean> {
    const trimmed = text.trim();
    if (!trimmed && !attachment) return false;
    if (isOffline) {
      setErrorMsg(interpolate(m.atlas.offlineNote, { assistant: BRAND.assistantName }));
      return false;
    }

    setErrorMsg(null);
    const historyPayload = buildAtlasHistoryPayload(turns, 6);
    const userTurnId = nextTurnId("user");
    const userTurn: AtlasChatTurn = {
      id: userTurnId,
      role: "user",
      content: trimmed,
      attachment: attachment
        ? {
            name: attachment.name,
            sizeBytes: attachment.size,
            mimeType: attachment.type || "application/octet-stream",
          }
        : null,
    };

    setTurns((prev) => [...prev, userTurn]);
    setLoading(true);

    try {
      const res = await assistWithAtlas({
        message: trimmed || null,
        activeTab: "check",
        language,
        screenContext,
        history: historyPayload,
        documentFile: attachment,
      });

      const assistantTurn: AtlasChatTurn = {
        id: nextTurnId("assistant"),
        role: "assistant",
        content: res.reply_text,
        blocked: res.blocked,
        citations: res.citations,
        toolTrace: res.tool_trace,
        fixCard: res.fix_card,
        rc123Checklist: res.rc123_checklist,
      };
      setTurns((prev) => [...prev, assistantTurn]);
      onResponse(res);
      return true;
    } catch (err) {
      const detail =
        err instanceof ApiError
          ? err.detail
          : err instanceof Error
            ? err.message
            : "Could not reach assistant. Please try again.";
      setErrorMsg(detail);
      setTurns((prev) => [
        ...prev,
        {
          id: nextTurnId("assistant-err"),
          role: "assistant",
          content: detail,
          errorMessage: detail,
        },
      ]);
      return true;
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
    const historyPayload = buildAtlasHistoryPayload(turns, 6);
    const typedText = query.trim();
    const userTurnId = nextTurnId("user-voice");
    const userTurn: AtlasChatTurn = {
      id: userTurnId,
      role: "user",
      content: typedText,
      transcript: null,
    };
    setTurns((prev) => [...prev, userTurn]);
    if (typedText) {
      setQuery("");
    }
    setLoading(true);

    try {
      const ext = mimeType.includes("mp4") ? "mp4" : mimeType.includes("wav") ? "wav" : "webm";
      const res = await assistWithAtlas({
        message: typedText || null,
        activeTab: "check",
        language,
        screenContext,
        history: historyPayload,
        audioFile: blob,
        audioFileName: `voice-note.${ext}`,
      });

      setTurns((prev) => {
        const updated = prev.map((t) =>
          t.id === userTurnId && res.transcript ? { ...t, transcript: res.transcript } : t,
        );
        return [
          ...updated,
          {
            id: nextTurnId("assistant"),
            role: "assistant",
            content: res.reply_text,
            blocked: res.blocked,
            citations: res.citations,
            toolTrace: res.tool_trace,
            fixCard: res.fix_card,
            rc123Checklist: res.rc123_checklist,
          },
        ];
      });
      onResponse(res);
    } catch (err) {
      const detail =
        err instanceof ApiError
          ? err.detail
          : err instanceof Error
            ? err.message
            : m.atlas.micDenied;
      setErrorMsg(detail);
      setTurns((prev) => [
        ...prev,
        {
          id: nextTurnId("assistant-err"),
          role: "assistant",
          content: detail,
          errorMessage: detail,
        },
      ]);
    } finally {
      setLoading(false);
    }
  }

  function handleResetChat() {
    setTurns([]);
    setErrorMsg(null);
    setQuery("");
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
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[6px] bg-atlas-soft text-atlas">
            <Sparkles className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="flex min-w-0 flex-col gap-0.5">
            <h2 className="text-[15px] font-semibold text-ink-primary">
              {interpolate(m.atlas.speakSnapTitle, { assistant: BRAND.assistantName })}
            </h2>
            <p className="text-xs leading-[18px] text-ink-secondary">
              {m.atlas.speakSnapSubtitle}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {turns.length > 0 && (
            <button
              type="button"
              onClick={handleResetChat}
              disabled={loading}
              aria-label={m.atlas.clearChatLabel}
              className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[6px] border border-border-strong bg-surface px-3.5 text-sm font-medium text-ink-primary transition-colors hover:bg-surface-subtle disabled:opacity-60"
            >
              <RotateCcw className="h-4 w-4 text-atlas" aria-hidden="true" />
              <span>{m.atlas.newChatBtn}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenGuide}
            className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[6px] border border-border-strong bg-surface px-3.5 text-sm font-medium text-ink-primary transition-colors hover:bg-surface-subtle"
          >
            <BookOpen className="h-4 w-4 text-brand" aria-hidden="true" />
            <span>{m.check.fieldGuideBtn}</span>
          </button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {chips.map((chip) => (
          <button
            key={chip.label}
            type="button"
            disabled={loading}
            onClick={() => {
              void submitTextOrAttachment({ text: chip.query, attachment: null });
            }}
            className="min-h-[48px] rounded-[6px] border border-border bg-surface-subtle px-3 text-xs font-medium text-ink-primary hover:border-border-strong disabled:opacity-60"
          >
            {chip.label}
          </button>
        ))}
      </div>

      {(turns.length > 0 || loading) && (
        <AtlasMessageThread
          turns={turns}
          isLoading={loading}
          assistantName={BRAND.assistantName}
          labels={{
            thinkingLabel: m.atlas.thinkingLabel,
            checkingRulesLabel: m.atlas.checkingRulesLabel,
            youSaidPrefix: m.atlas.youSaidPrefix,
            citationsLabel: m.atlas.citationsLabel,
            fixCardLabel: m.atlas.fixCardLabel,
            rc123ReadyTemplate: m.atlas.rc123ReadyLabel,
            seeTraceTemplate: m.atlas.seeTrace,
            voiceNoteFallbackLabel: m.atlas.voiceNoteFallbackLabel,
          }}
        />
      )}

      {errorMsg && turns.length === 0 && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-[6px] border border-block-border bg-block-bg px-3 py-2.5 text-xs leading-[18px] text-block-ink"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      )}

      <AtlasComposer
        language={language}
        isBusy={loading}
        isOffline={isOffline}
        offlineMessage={interpolate(m.atlas.offlineNote, { assistant: BRAND.assistantName })}
        value={query}
        onChange={setQuery}
        onSubmit={submitTextOrAttachment}
        onSendAudio={submitVoiceBlob}
        cameraLabels={m.camera}
        labels={{
          inputPlaceholder: m.atlas.inputPlaceholder,
          sendBtn: m.atlas.sendBtn,
          askingBtn: m.atlas.askingBtn,
          speakBtn: m.atlas.speakBtn,
          stopSpeakBtn: m.atlas.stopSpeakBtn,
          listeningLiveNote: m.atlas.listeningLiveNote,
          recordingNote: m.atlas.recordingNote,
          micDenied: m.atlas.micDenied,
          dropFileHint: m.atlas.dropFileHint,
          attachPhotoBtn: m.atlas.attachPhotoBtn,
          attachFileBtn: m.atlas.attachFileBtn,
          removeAttachmentLabel: m.atlas.removeAttachmentLabel,
          composerDisclaimer: interpolate(m.atlas.composerDisclaimer, {
            assistant: BRAND.assistantName,
          }),
          attachmentEmpty: m.atlas.attachmentEmpty,
          attachmentTooLarge: m.atlas.attachmentTooLarge,
          attachmentUnsupported: m.atlas.attachmentUnsupported,
          fileInputAriaLabel: m.check.deedTitle,
        }}
      />
    </section>
  );
}
