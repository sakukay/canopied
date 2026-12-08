"use client";

import { useState } from "react";
import { BookOpen, ChevronDown, ChevronUp, Compass, ShieldAlert, X } from "lucide-react";
import { BRAND } from "@/config/brand";
import type { KBCitation, TraceStep } from "@/lib/api";
import {
  SAMPLE_EUDR_CITATIONS,
  type WatchPlotRecord,
} from "@/lib/sampleWatchData";
import BottomSheet from "@/components/ui/BottomSheet";
import StatusBadge from "@/components/ui/StatusBadge";

export interface InspectorRailResponse {
  query: string;
  summary: string;
  blockedReason: string | null;
  matchedPlots: WatchPlotRecord[];
  citations?: KBCitation[];
  toolTrace?: TraceStep[];
  toolsCalled?: string[];
  isLoading?: boolean;
  errorMessage?: string | null;
}

interface AssistantInspectorRailProps {
  open: boolean;
  onClose: () => void;
  response: InspectorRailResponse | null;
  onQuickCommand: (cmd: string) => void;
  onSelectPlot: (plot: WatchPlotRecord) => void;
}

const PRESET_COMMANDS = [
  "Show plots within 3 km of Sinharaja",
  "Scan for forest clearing",
  "Why is this plot flagged?",
];

function RailContent({
  response,
  onQuickCommand,
  onSelectPlot,
}: {
  response: InspectorRailResponse | null;
  onQuickCommand: (cmd: string) => void;
  onSelectPlot: (plot: WatchPlotRecord) => void;
}) {
  const [traceOpen, setTraceOpen] = useState(false);

  const citationsToRender: { docSource: string; sectionRef: string; snippet: string }[] =
    response && !response.isLoading
      ? (response.citations || []).map((c) => ({
          docSource: c.doc_source,
          sectionRef: c.section_ref,
          snippet: c.snippet,
        }))
      : SAMPLE_EUDR_CITATIONS;

  const toolTrace = response?.toolTrace || [];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-ink-muted">Quick compliance queries</span>
        <div className="flex flex-wrap gap-1.5">
          {PRESET_COMMANDS.map((cmd) => (
            <button
              key={cmd}
              type="button"
              onClick={() => onQuickCommand(cmd)}
              className="min-h-[36px] rounded-[6px] border border-border bg-surface-subtle px-2.5 py-1 text-left text-xs font-medium text-ink-primary hover:border-border-strong"
            >
              {cmd}
            </button>
          ))}
        </div>
      </div>

      {response?.isLoading ? (
        <div
          aria-live="polite"
          className="flex flex-col gap-2.5 rounded-[8px] border border-border bg-surface p-3.5"
        >
          <div className="text-xs text-ink-muted">Query: {response.query}</div>
          <div className="h-4 w-44 animate-pulse rounded bg-border" />
          <div className="h-3 w-full animate-pulse rounded bg-surface-subtle" />
          <div className="h-3 w-4/5 animate-pulse rounded bg-surface-subtle" />
        </div>
      ) : response ? (
        <div className="flex flex-col gap-3 rounded-[8px] border border-border bg-surface p-3.5">
          <div className="text-xs text-ink-muted">Query: {response.query}</div>

          {response.errorMessage && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[6px] border border-review-border bg-review-bg p-3 text-xs leading-[18px] text-review-ink"
            >
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{response.errorMessage}</span>
            </div>
          )}

          {response.blockedReason ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[6px] border border-block-border bg-block-bg p-3 text-xs leading-[18px] text-block-ink"
            >
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{response.blockedReason}</span>
            </div>
          ) : (
            <p className="text-sm leading-6 text-ink-primary">{response.summary}</p>
          )}

          {response.matchedPlots.length > 0 && (
            <div className="flex flex-col gap-2">
              {response.matchedPlots.map((plot) => (
                <button
                  key={plot.id}
                  type="button"
                  onClick={() => onSelectPlot(plot)}
                  className="flex items-center justify-between gap-2 rounded-[6px] border border-border bg-surface-subtle p-2.5 text-left hover:border-border-strong"
                >
                  <div className="flex flex-col gap-0.5">
                    <span className="text-xs font-semibold text-ink-primary">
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

          {toolTrace.length > 0 && (
            <div className="rounded-[6px] border border-border bg-surface-subtle">
              <button
                type="button"
                onClick={() => setTraceOpen((prev) => !prev)}
                aria-expanded={traceOpen}
                className="flex min-h-[40px] w-full items-center justify-between px-3 text-left text-xs font-medium text-ink-primary"
              >
                <span>
                  See how {BRAND.assistantName} checked this ({toolTrace.length} steps)
                </span>
                {traceOpen ? (
                  <ChevronUp className="h-3.5 w-3.5 text-ink-secondary" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5 text-ink-secondary" aria-hidden="true" />
                )}
              </button>
              {traceOpen && (
                <div className="flex flex-col gap-1.5 border-t border-border p-2.5">
                  {toolTrace.map((step, idx) => (
                    <div key={idx} className="rounded-[6px] border border-border bg-surface p-2 text-[11px]">
                      <div className="flex items-center justify-between gap-2 font-semibold text-ink-primary">
                        <span>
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
      ) : (
        <div className="rounded-[8px] border border-border bg-surface-subtle p-3.5 text-xs leading-[18px] text-ink-secondary">
          Run a query in the Map Command Bar or click Ask {BRAND.assistantName} on any plot to
          inspect deterministic findings and EU Manual v3.0 citations.
        </div>
      )}

      {citationsToRender.length > 0 && (
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-ink-primary">
            <BookOpen className="h-3.5 w-3.5 text-atlas" aria-hidden="true" />
            <span>Cited EU Manual v3.0 Rules</span>
          </div>
          {citationsToRender.map((cit, idx) => (
            <div key={idx} className="rounded-[6px] border border-border bg-surface p-3 text-xs">
              <p className="font-semibold text-ink-primary">
                {cit.docSource} ({cit.sectionRef})
              </p>
              <p className="mt-1 leading-[18px] text-ink-secondary">{cit.snippet}</p>
            </div>
          ))}
        </div>
      )}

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
  response,
  onQuickCommand,
  onSelectPlot,
}: AssistantInspectorRailProps) {
  if (!open) return null;

  return (
    <>
      <aside
        aria-label={`${BRAND.assistantName} docked inspector rail`}
        className="hidden w-[360px] shrink-0 flex-col gap-4 rounded-[8px] border border-border bg-surface p-4 lg:flex"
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
          <button
            type="button"
            onClick={onClose}
            aria-label="Close inspector rail"
            className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-[6px] border border-border bg-surface text-ink-secondary hover:border-border-strong"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <RailContent
          response={response}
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
          <RailContent
            response={response}
            onQuickCommand={onQuickCommand}
            onSelectPlot={onSelectPlot}
          />
        </BottomSheet>
      </div>
    </>
  );
}
