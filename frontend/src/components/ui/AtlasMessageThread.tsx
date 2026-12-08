"use client";

import { useEffect, useRef, useState } from "react";
import {
  BookOpen,
  ChevronDown,
  ChevronUp,
  FileCheck2,
  Paperclip,
  ShieldAlert,
  Sparkles,
  User,
} from "lucide-react";
import FormattedReplyText from "@/components/ui/FormattedReplyText";
import StatusBadge from "@/components/ui/StatusBadge";
import { formatAttachmentSize } from "@/lib/atlasFormatting";
import type {
  FixCard,
  KBCitation,
  RC123Checklist,
  TraceStep,
} from "@/lib/api";
import type { WatchPlotRecord } from "@/lib/sampleWatchData";

export interface AtlasAttachmentMeta {
  name: string;
  sizeBytes: number;
  mimeType: string;
}

export interface AtlasChatTurn {
  id: string;
  role: "user" | "assistant";
  content: string;
  transcript?: string | null;
  attachment?: AtlasAttachmentMeta | null;
  blocked?: boolean;
  errorMessage?: string | null;
  citations?: KBCitation[];
  toolTrace?: TraceStep[];
  matchedPlots?: WatchPlotRecord[];
  fixCard?: FixCard | null;
  rc123Checklist?: RC123Checklist | null;
}

export interface AtlasThreadLabels {
  thinkingLabel: string;
  checkingRulesLabel: string;
  youSaidPrefix: string;
  citationsLabel: string;
  fixCardLabel: string;
  rc123ReadyTemplate: string;
  seeTraceTemplate: string;
  voiceNoteFallbackLabel?: string;
}

interface AtlasMessageThreadProps {
  turns: AtlasChatTurn[];
  isLoading: boolean;
  assistantName: string;
  labels: AtlasThreadLabels;
  onSelectPlot?: (plot: WatchPlotRecord) => void;
  maxHeightClass?: string;
}

function interpolateTemplate(
  template: string,
  vars: Record<string, string | number>,
): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) =>
    key in vars ? String(vars[key]) : `{${key}}`,
  );
}

export default function AtlasMessageThread({
  turns,
  isLoading,
  assistantName,
  labels,
  onSelectPlot,
  maxHeightClass = "max-h-[420px]",
}: AtlasMessageThreadProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [openTraceIds, setOpenTraceIds] = useState<Record<string, boolean>>({});
  const [thinkingPhase, setThinkingPhase] = useState<0 | 1>(0);

  useEffect(() => {
    if (!isLoading) {
      setThinkingPhase(0);
      return;
    }
    const timer = window.setTimeout(() => {
      setThinkingPhase(1);
    }, 1100);
    return () => {
      window.clearTimeout(timer);
    };
  }, [isLoading]);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const prefersReduced =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({
      top: el.scrollHeight,
      behavior: prefersReduced ? "auto" : "smooth",
    });
  }, [turns.length, isLoading]);

  function toggleTrace(turnId: string) {
    setOpenTraceIds((prev) => ({ ...prev, [turnId]: !prev[turnId] }));
  }

  return (
    <div
      ref={scrollContainerRef}
      role="log"
      aria-live="polite"
      aria-label={`${assistantName} conversation`}
      className={`flex w-full min-w-0 flex-col gap-3 overflow-x-hidden overflow-y-auto rounded-[8px] border border-border bg-canvas p-3 ${maxHeightClass}`}
    >
      {turns.map((turn) => {
        if (turn.role === "user") {
          const spokenText = turn.transcript ? `${labels.youSaidPrefix} ${turn.transcript}` : null;
          const bodyText =
            turn.content.trim() ||
            spokenText ||
            (turn.attachment ? turn.attachment.name : labels.voiceNoteFallbackLabel || "Voice clip");

          return (
            <div
              key={turn.id}
              className="atlas-turn-enter flex items-start justify-end gap-2.5"
            >
              <div className="flex max-w-[88%] min-w-0 flex-col items-end gap-1.5 rounded-[8px] border border-border-strong bg-surface px-3 py-2.5 text-sm leading-6 text-ink-primary">
                {turn.transcript && turn.content.trim() && (
                  <p className="w-full break-words text-xs font-medium text-atlas">
                    {labels.youSaidPrefix} {turn.transcript}
                  </p>
                )}
                <p className="w-full break-words whitespace-pre-wrap">{bodyText}</p>
                {turn.attachment && (
                  <span className="inline-flex max-w-full items-center gap-1.5 rounded-[6px] border border-border bg-surface-subtle px-2.5 py-1 text-xs text-ink-secondary">
                    <Paperclip className="h-3.5 w-3.5 shrink-0 text-atlas" aria-hidden="true" />
                    <span className="truncate">{turn.attachment.name}</span>
                    <span className="shrink-0 tabular-nums text-ink-muted">
                      {formatAttachmentSize(turn.attachment.sizeBytes)}
                    </span>
                  </span>
                )}
              </div>
              <span
                aria-hidden="true"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border border-border bg-surface text-ink-secondary"
              >
                <User className="h-4 w-4" />
              </span>
            </div>
          );
        }

        const isTraceOpen = Boolean(openTraceIds[turn.id]);
        const citations = turn.citations ?? [];
        const toolTrace = turn.toolTrace ?? [];
        const matchedPlots = turn.matchedPlots ?? [];

        return (
          <div
            key={turn.id}
            className="atlas-turn-enter flex items-start gap-2.5"
          >
            <span
              aria-hidden="true"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] bg-atlas-soft text-atlas"
            >
              <Sparkles className="h-4 w-4" />
            </span>

            <div
              className={`flex min-w-0 flex-1 flex-col gap-3 rounded-[8px] border p-3.5 ${
                turn.blocked
                  ? "border-block-border bg-block-bg text-block-ink"
                  : "border-border bg-surface text-ink-primary"
              }`}
            >
              {turn.errorMessage && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-[6px] border border-review-border bg-review-bg px-3 py-2 text-xs leading-[18px] text-review-ink"
                >
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="min-w-0 break-words">{turn.errorMessage}</span>
                </div>
              )}

              {turn.blocked ? (
                <div role="alert" className="flex items-start gap-2">
                  <ShieldAlert className="mt-1 h-4 w-4 shrink-0 text-block-ink" aria-hidden="true" />
                  <FormattedReplyText text={turn.content} className="text-block-ink" />
                </div>
              ) : (
                <FormattedReplyText text={turn.content} />
              )}

              {matchedPlots.length > 0 && (
                <div className="flex flex-col gap-2">
                  {matchedPlots.map((plot) => (
                    <button
                      key={plot.id}
                      type="button"
                      onClick={() => onSelectPlot?.(plot)}
                      className="flex min-h-[48px] items-center justify-between gap-2 rounded-[6px] border border-border bg-surface-subtle p-2.5 text-left hover:border-border-strong"
                    >
                      <div className="flex min-w-0 flex-col gap-0.5">
                        <span className="truncate text-xs font-semibold text-ink-primary">
                          {plot.plotRef} ({plot.gnDivision})
                        </span>
                        <span className="tabular-nums text-[11px] text-ink-secondary">
                          {plot.wdpaOverlap
                            ? `0.0 km (Overlap: ${plot.nearestReserveName})`
                            : `${plot.nearestReserveKm.toFixed(1)} km from ${plot.nearestReserveName}`}
                        </span>
                      </div>
                      <StatusBadge verdict={plot.verdict} />
                    </button>
                  ))}
                </div>
              )}

              {turn.rc123Checklist && (
                <div className="rounded-[6px] border border-review-border bg-review-bg p-3 text-xs text-review-ink">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <FileCheck2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>
                      {interpolateTemplate(labels.rc123ReadyTemplate, {
                        count: turn.rc123Checklist.checklist_items.length,
                      })}
                    </span>
                  </div>
                  <p className="mt-1 leading-[18px] text-ink-secondary">
                    {turn.rc123Checklist.subtitle}
                  </p>
                </div>
              )}

              {turn.fixCard && !turn.rc123Checklist && (
                <div className="rounded-[6px] border border-border bg-surface-subtle p-3 text-xs">
                  <span className="font-semibold text-ink-primary">
                    {labels.fixCardLabel}: {turn.fixCard.headline}
                  </span>
                  <ul className="mt-1.5 list-disc space-y-1 pl-4 text-ink-secondary">
                    {turn.fixCard.steps.slice(0, 3).map((step, idx) => (
                      <li key={idx}>{step}</li>
                    ))}
                  </ul>
                </div>
              )}

              {citations.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-ink-primary">
                    <BookOpen className="h-3.5 w-3.5 text-atlas" aria-hidden="true" />
                    <span>{labels.citationsLabel}</span>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {citations.slice(0, 2).map((cit, idx) => (
                      <div
                        key={idx}
                        className="min-w-0 rounded-[6px] border border-border bg-surface-subtle p-2.5 text-xs break-words"
                      >
                        <p className="font-semibold text-ink-primary break-words">
                          {cit.doc_source} ({cit.section_ref})
                        </p>
                        <p className="mt-1 leading-[18px] text-ink-secondary break-words">{cit.snippet}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {toolTrace.length > 0 && (
                <div className="rounded-[6px] border border-border bg-surface-subtle">
                  <button
                    type="button"
                    onClick={() => toggleTrace(turn.id)}
                    aria-expanded={isTraceOpen}
                    className="flex min-h-[48px] w-full items-center justify-between px-3 text-left text-xs font-medium text-ink-primary hover:bg-surface"
                  >
                    <span>
                      {interpolateTemplate(labels.seeTraceTemplate, {
                        assistant: assistantName,
                        count: toolTrace.length,
                      })}
                    </span>
                    {isTraceOpen ? (
                      <ChevronUp className="h-4 w-4 text-ink-secondary" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="h-4 w-4 text-ink-secondary" aria-hidden="true" />
                    )}
                  </button>
                  {isTraceOpen && (
                    <div className="flex min-w-0 flex-col gap-1.5 border-t border-border p-3">
                      {toolTrace.map((step, idx) => (
                        <div
                          key={idx}
                          className="min-w-0 rounded-[6px] border border-border bg-surface p-2 text-xs"
                        >
                          <div className="flex min-w-0 items-start justify-between gap-2">
                            <span className="min-w-0 font-semibold text-ink-primary break-all">
                              L{step.level}: {step.title} ({step.tool})
                            </span>
                            <span className="shrink-0 tabular-nums text-ink-muted">
                              {step.latency_ms.toFixed(1)} ms
                            </span>
                          </div>
                          <p className="mt-0.5 text-ink-secondary break-words">{step.summary}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        );
      })}

      {isLoading && (
        <div
          aria-live="polite"
          className="atlas-turn-enter flex items-start gap-2.5"
        >
          <span
            aria-hidden="true"
            className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] p-[2px]"
          >
            <span className="atlas-thinking-ring absolute inset-0 rounded-[6px]" />
            <span className="relative flex h-full w-full items-center justify-center rounded-[4px] bg-atlas-soft text-atlas">
              <Sparkles className="h-4 w-4" />
            </span>
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-2 rounded-[8px] border border-border bg-surface p-3.5">
            <span className="text-xs font-medium text-atlas">
              {thinkingPhase === 0 ? labels.thinkingLabel : labels.checkingRulesLabel}
            </span>
            <div className="h-3 w-48 animate-pulse rounded bg-surface-subtle" />
            <div className="h-3 w-full animate-pulse rounded bg-surface-subtle" />
          </div>
        </div>
      )}
    </div>
  );
}
