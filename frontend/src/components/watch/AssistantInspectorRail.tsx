"use client";

import { BookOpen, Compass, RotateCcw, X } from "lucide-react";
import AtlasComposer from "@/components/ui/AtlasComposer";
import AtlasMessageThread, {
  type AtlasChatTurn,
} from "@/components/ui/AtlasMessageThread";
import BottomSheet from "@/components/ui/BottomSheet";
import { BRAND } from "@/config/brand";
import { getMessages, interpolate } from "@/lib/i18n";
import {
  SAMPLE_EUDR_CITATIONS,
  type WatchPlotRecord,
} from "@/lib/sampleWatchData";

interface AssistantInspectorRailProps {
  open: boolean;
  onClose: () => void;
  turns: AtlasChatTurn[];
  isLoading: boolean;
  composerValue: string;
  onComposerChange: (nextValue: string) => void;
  onSendMessage: (payload: { text: string; attachment: File | null }) => Promise<boolean>;
  onSendAudio: (blob: Blob, mimeType: string) => Promise<void>;
  onQuickCommand: (cmd: string) => void;
  onClearChat: () => void;
  onSelectPlot: (plot: WatchPlotRecord) => void;
}

const PRESET_COMMANDS = [
  "Show plots within 3 km of Sinharaja",
  "Scan for forest clearing",
  "Why is this plot flagged?",
];

function RailContent({
  turns,
  isLoading,
  composerValue,
  onComposerChange,
  onSendMessage,
  onSendAudio,
  onQuickCommand,
  onSelectPlot,
}: Omit<AssistantInspectorRailProps, "open" | "onClose" | "onClearChat">) {
  const m = getMessages("en");

  return (
    <div className="flex min-w-0 flex-col gap-3.5">
      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-ink-muted">Quick compliance queries</span>
        <div className="flex flex-wrap gap-1.5">
          {PRESET_COMMANDS.map((cmd) => (
            <button
              key={cmd}
              type="button"
              disabled={isLoading}
              onClick={() => onQuickCommand(cmd)}
              className="min-h-[48px] rounded-[6px] border border-border bg-surface-subtle px-3 py-1.5 text-left text-xs font-medium text-ink-primary hover:border-border-strong disabled:opacity-60"
            >
              {cmd}
            </button>
          ))}
        </div>
      </div>

      {turns.length > 0 || isLoading ? (
        <AtlasMessageThread
          turns={turns}
          isLoading={isLoading}
          assistantName={BRAND.assistantName}
          onSelectPlot={onSelectPlot}
          maxHeightClass="max-h-[400px]"
          labels={{
            thinkingLabel: m.atlas.thinkingLabel,
            checkingRulesLabel: m.atlas.checkingRulesLabel,
            youSaidPrefix: m.atlas.youSaidPrefix,
            citationsLabel: "Cited EU Manual v3.0 Rules",
            fixCardLabel: m.atlas.fixCardLabel,
            rc123ReadyTemplate: m.atlas.rc123ReadyLabel,
            seeTraceTemplate: m.atlas.seeTrace,
            voiceNoteFallbackLabel: m.atlas.voiceNoteFallbackLabel,
          }}
        />
      ) : (
        <div className="flex flex-col gap-3">
          <div className="rounded-[8px] border border-border bg-surface-subtle p-3.5 text-xs leading-[18px] text-ink-secondary">
            Run a query in the Map Command Bar, type below, or click Ask {BRAND.assistantName} on
            any plot to inspect deterministic findings and EU Manual v3.0 citations.
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-ink-primary">
              <BookOpen className="h-3.5 w-3.5 text-atlas" aria-hidden="true" />
              <span>Cited EU Manual v3.0 Rules</span>
            </div>
            {SAMPLE_EUDR_CITATIONS.map((cit, idx) => (
              <div key={idx} className="rounded-[6px] border border-border bg-surface p-3 text-xs">
                <p className="font-semibold text-ink-primary">
                  {cit.docSource} ({cit.sectionRef})
                </p>
                <p className="mt-1 leading-[18px] text-ink-secondary">{cit.snippet}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      <AtlasComposer
        language="en"
        isBusy={isLoading}
        compact
        allowAttachments
        value={composerValue}
        onChange={onComposerChange}
        onSubmit={onSendMessage}
        onSendAudio={onSendAudio}
        cameraLabels={m.camera}
        labels={{
          inputPlaceholder: `Ask ${BRAND.assistantName} about flagged plots, 3 km buffers, or EUDR rules...`,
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
          fileInputAriaLabel: "Attach supporting document for assistant",
        }}
      />

      <div className="rounded-[6px] border border-border bg-surface-subtle p-3 text-[11px] leading-[16px] text-ink-muted">
        Safety boundaries: {BRAND.assistantName} never invents GPS coordinates, never softens RED or
        AMBER verdicts, and never executes human sign-off or TRACES exports.
      </div>
    </div>
  );
}

export default function AssistantInspectorRail({
  open,
  onClose,
  turns,
  isLoading,
  composerValue,
  onComposerChange,
  onSendMessage,
  onSendAudio,
  onQuickCommand,
  onClearChat,
  onSelectPlot,
}: AssistantInspectorRailProps) {
  if (!open) return null;

  return (
    <>
      <aside
        aria-label={`${BRAND.assistantName} docked inspector rail`}
        className="hidden w-[380px] shrink-0 flex-col gap-4 rounded-[8px] border border-border bg-surface p-4 lg:flex"
      >
        <div className="flex items-center justify-between gap-2 border-b border-border pb-3">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-[6px] bg-atlas-soft text-atlas">
              <Compass className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-ink-primary">
                {BRAND.assistantName} Inspector
              </h2>
              <p className="text-[11px] text-ink-muted">Docked compliance rail</p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {turns.length > 0 && (
              <button
                type="button"
                onClick={onClearChat}
                disabled={isLoading}
                aria-label="Clear inspector chat"
                className="inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-[6px] border border-border bg-surface px-2.5 text-xs font-medium text-ink-primary hover:border-border-strong disabled:opacity-60"
              >
                <RotateCcw className="h-3.5 w-3.5 text-atlas" aria-hidden="true" />
                <span>New chat</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close inspector rail"
              className="inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-[6px] border border-border bg-surface text-ink-secondary hover:border-border-strong"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <RailContent
          turns={turns}
          isLoading={isLoading}
          composerValue={composerValue}
          onComposerChange={onComposerChange}
          onSendMessage={onSendMessage}
          onSendAudio={onSendAudio}
          onQuickCommand={onQuickCommand}
          onSelectPlot={onSelectPlot}
        />
      </aside>

      <div className="lg:hidden">
        <BottomSheet
          open={open}
          onClose={onClose}
          title={`${BRAND.assistantName} Inspector`}
          subtitle="Docked compliance rail"
        >
          <div className="flex flex-col gap-3">
            {turns.length > 0 && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={onClearChat}
                  disabled={isLoading}
                  className="inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-[6px] border border-border bg-surface px-3 text-xs font-medium text-ink-primary hover:border-border-strong disabled:opacity-60"
                >
                  <RotateCcw className="h-3.5 w-3.5 text-atlas" aria-hidden="true" />
                  <span>New chat</span>
                </button>
              </div>
            )}
            <RailContent
              turns={turns}
              isLoading={isLoading}
              composerValue={composerValue}
              onComposerChange={onComposerChange}
              onSendMessage={onSendMessage}
              onSendAudio={onSendAudio}
              onQuickCommand={onQuickCommand}
              onSelectPlot={onSelectPlot}
            />
          </div>
        </BottomSheet>
      </div>
    </>
  );
}
