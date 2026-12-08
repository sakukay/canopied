"use client";

import { useState } from "react";
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Download,
  FileCheck2,
  MessageSquareShare,
  Printer,
  Satellite,
  ShieldAlert,
  Trees,
} from "lucide-react";
import { BRAND } from "@/config/brand";
import type { LanguageCode, LegalityTier, PlotAuditResult, VerdictType } from "@/lib/api";
import {
  formatAreaHa,
  formatArpDisplay,
  formatKg,
  formatReserveDistance,
} from "@/lib/geo";
import { getMessages, interpolate } from "@/lib/i18n";
import {
  buildPrintableFixCardHtml,
  buildPrintableLandReportHtml,
  downloadLandReportGeoJson,
  downloadPrintableHtml,
  printHtmlDocument,
} from "@/lib/landReport";

interface VerdictResultPanelProps {
  result: PlotAuditResult;
  language?: LanguageCode;
  acres?: number | null;
  roods?: number | null;
  perches?: number | null;
  ownerName?: string | null;
  permitCode?: string | null;
  legalityTier?: LegalityTier;
}

const VERDICT_STYLES: Record<
  VerdictType,
  {
    container: string;
    badge: string;
  }
> = {
  GREEN: {
    container: "border-pass-border bg-pass-bg text-pass-ink",
    badge: "bg-brand text-white",
  },
  AMBER: {
    container: "border-review-border bg-review-bg text-review-ink",
    badge: "bg-review-ink text-white",
  },
  RED: {
    container: "border-block-border bg-block-bg text-block-ink",
    badge: "bg-block-ink text-white",
  },
};

function VerdictIcon({ verdict }: { verdict: VerdictType }) {
  if (verdict === "GREEN") {
    return <CheckCircle2 className="h-6 w-6 shrink-0" aria-hidden="true" />;
  }
  if (verdict === "AMBER") {
    return <AlertTriangle className="h-6 w-6 shrink-0" aria-hidden="true" />;
  }
  return <ShieldAlert className="h-6 w-6 shrink-0" aria-hidden="true" />;
}

function CompositeCard({
  title,
  windowLabel,
  imageUrl,
  cloudPct,
  cloudFallback,
  language,
}: {
  title: string;
  windowLabel: string;
  imageUrl: string | null;
  cloudPct: number | null;
  cloudFallback: boolean;
  language: LanguageCode;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const m = getMessages(language);

  return (
    <div className="flex flex-col gap-2 rounded-[8px] border border-border bg-surface p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium text-ink-primary">{title}</span>
        {cloudPct !== null && (
          <span className="tabular-nums text-xs text-ink-muted">
            {interpolate(m.result.cloudLabel, { pct: cloudPct.toFixed(1) })}
          </span>
        )}
      </div>

      {imageUrl && !imgFailed ? (
        <div className="overflow-hidden rounded-[6px] border border-border bg-surface-subtle">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={imageUrl}
            alt={title}
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="h-44 w-full object-cover"
          />
        </div>
      ) : (
        <div className="flex h-44 flex-col items-center justify-center gap-2 rounded-[6px] border border-border bg-surface-subtle p-4 text-center text-xs text-ink-secondary">
          <Satellite className="h-5 w-5 text-ink-muted" aria-hidden="true" />
          <span>
            {cloudFallback ? m.result.cloudFallbackMsg : m.result.previewUnavailableMsg}
          </span>
        </div>
      )}

      <span className="tabular-nums text-xs text-ink-muted">
        {interpolate(m.result.windowLabel, { window: windowLabel || "--" })}
      </span>
    </div>
  );
}

export default function VerdictResultPanel({
  result,
  language = "en",
  acres,
  roods,
  perches,
  ownerName,
  permitCode,
  legalityTier,
}: VerdictResultPanelProps) {
  const [traceOpen, setTraceOpen] = useState(false);
  const [geojsonOpen, setGeojsonOpen] = useState(false);

  const m = getMessages(language);
  const style = VERDICT_STYLES[result.verdict.verdict];
  const verdictBadgeLabel =
    result.verdict.verdict === "GREEN"
      ? m.result.passLabel
      : result.verdict.verdict === "AMBER"
        ? m.result.reviewLabel
        : m.result.blockLabel;
  const sat = result.satellite;
  const hdx = result.hdx;
  const wdpa = result.wdpa;
  const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(result.fix_card.whatsapp_text)}`;
  const rc123WhatsappUrl = result.rc123_checklist
    ? `https://wa.me/?text=${encodeURIComponent(result.rc123_checklist.whatsapp_text)}`
    : null;

  const reportContext = {
    language,
    acres,
    roods,
    perches,
    ownerName,
    permitCode,
    legalityTier,
  };

  const lossSummary =
    sat && sat.post_2020_loss_ha !== null
      ? sat.post_2020_loss_ha > 0
        ? `${sat.post_2020_loss_ha.toFixed(2)} ha${sat.loss_year ? ` (${sat.loss_year})` : ""}`
        : "0.00 ha"
      : "--";

  function handleDownloadGeojson() {
    downloadLandReportGeoJson(result, reportContext);
  }

  function handlePrintLandReport() {
    const html = buildPrintableLandReportHtml(result, reportContext);
    printHtmlDocument(html, "land-report-summary.html");
  }

  function handleDownloadLandReportHtml() {
    const html = buildPrintableLandReportHtml(result, reportContext);
    downloadPrintableHtml(html, result, "land-report");
  }

  function handlePrintFixCard() {
    const html = buildPrintableFixCardHtml(result, reportContext);
    printHtmlDocument(html, "fix-card.html");
  }

  function handleDownloadFixCardHtml() {
    const html = buildPrintableFixCardHtml(result, reportContext);
    downloadPrintableHtml(html, result, "fix-card");
  }

  return (
    <section className="flex flex-col gap-4" aria-label="Plot verification result">
      <div className={`flex flex-col gap-3 rounded-[8px] border p-5 ${style.container}`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <VerdictIcon verdict={result.verdict.verdict} />
            <div className="flex flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`rounded-[6px] px-2 py-0.5 text-xs font-semibold tracking-wide ${style.badge}`}
                >
                  {verdictBadgeLabel}
                </span>
                <span className="text-xs font-medium opacity-85">{result.verdict.rule_id}</span>
              </div>
              <h2 className="text-lg font-semibold leading-6">{result.verdict.ui_label}</h2>
            </div>
          </div>
        </div>

        {result.verdict.explanation_text && (
          <p className="text-sm leading-6">{result.verdict.explanation_text}</p>
        )}

        <div className="rounded-[6px] border border-current/20 bg-surface/70 px-3 py-2 text-xs font-medium">
          {result.watermarked_notice}
        </div>

        <div className="flex flex-wrap gap-2 pt-1">
          <button
            type="button"
            onClick={handleDownloadGeojson}
            className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[6px] bg-brand px-4 text-sm font-medium text-white transition-colors hover:bg-brand-hover"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            <span>{m.result.downloadLandReport}</span>
          </button>

          <button
            type="button"
            onClick={handlePrintLandReport}
            className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[6px] border border-border-strong bg-surface px-4 text-sm font-medium text-ink-primary transition-colors hover:bg-surface-subtle"
          >
            <Printer className="h-4 w-4 text-brand" aria-hidden="true" />
            <span>{m.result.printLandReport}</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadLandReportHtml}
            className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[6px] border border-border-strong bg-surface px-4 text-sm font-medium text-ink-primary transition-colors hover:bg-surface-subtle"
          >
            <Download className="h-4 w-4 text-ink-secondary" aria-hidden="true" />
            <span>{m.result.downloadLandReportHtml}</span>
          </button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div className="flex flex-col gap-1 rounded-[8px] border border-border bg-surface p-4">
          <span className="text-xs text-ink-muted">{m.result.mappedArea}</span>
          <span className="tabular-nums text-[15px] font-semibold text-ink-primary">
            {result.deed_area_ha
              ? formatArpDisplay(acres, roods, perches, result.geometry.effective_area_ha)
              : formatAreaHa(result.geometry.effective_area_ha)}
          </span>
          {result.arp && (
            <span className="tabular-nums text-xs text-ink-secondary">
              {interpolate(m.result.deedVsGpsGap, {
                pct: result.arp.diff_pct.toFixed(1),
                status: result.arp.status,
              })}
            </span>
          )}
        </div>

        <div className="flex flex-col gap-1 rounded-[8px] border border-border bg-surface p-4">
          <span className="text-xs text-ink-muted">{m.result.locationHdx}</span>
          <span className="text-[15px] font-semibold text-ink-primary">
            {hdx?.in_sri_lanka
              ? `${hdx.gn_division || "--"}, ${hdx.district || "--"}`
              : hdx?.error_code || m.result.outsideSriLanka}
          </span>
          <span className="text-xs text-ink-secondary">
            {hdx?.in_sri_lanka
              ? interpolate(m.result.dsDivisionSuffix, { ds: hdx.ds_division || "--" })
              : hdx?.message || m.result.verifyCoords}
          </span>
        </div>

        <div className="flex flex-col gap-1 rounded-[8px] border border-border bg-surface p-4">
          <span className="text-xs text-ink-muted">{m.result.reserveDistance}</span>
          <span className="tabular-nums text-[15px] font-semibold text-ink-primary">
            {wdpa
              ? formatReserveDistance(
                  wdpa.nearest_reserve_km,
                  wdpa.nearest_reserve_name,
                  wdpa.wdpa_overlap,
                )
              : "--"}
          </span>
          <span className="text-xs text-ink-secondary">
            {wdpa?.wdpa_overlap
              ? m.result.wdpaOverlapNote
              : wdpa?.within_buffer_3km
                ? m.result.wdpaBufferNote
                : m.result.wdpaOutsideNote}
          </span>
        </div>

        <div className="flex flex-col gap-1 rounded-[8px] border border-border bg-surface p-4">
          <span className="text-xs text-ink-muted">{m.result.baselineLoss}</span>
          <span className="tabular-nums text-[15px] font-semibold text-ink-primary">
            {sat?.jrc_2020_forest === true
              ? m.result.forestIn2020
              : sat?.jrc_2020_forest === false
                ? m.result.nonForestIn2020
                : m.result.unverified2020}
          </span>
          <span className="tabular-nums text-xs text-ink-secondary">
            {interpolate(m.result.post2020LossPrefix, { loss: lossSummary })}
          </span>
        </div>

        <div className="flex flex-col gap-1 rounded-[8px] border border-border bg-surface p-4 sm:col-span-2 lg:col-span-2">
          <span className="text-xs text-ink-muted">{m.result.rrislCapacity}</span>
          <span className="tabular-nums text-[15px] font-semibold text-ink-primary">
            {result.rrisl_capacity
              ? interpolate(m.result.rrislCapFormula, {
                  normal: formatKg(result.rrisl_capacity.normal_annual_capacity_kg),
                  ceiling: formatKg(result.rrisl_capacity.ceiling_annual_capacity_kg),
                })
              : "--"}
          </span>
          <span className="tabular-nums text-xs text-ink-secondary">{m.result.rrislCapNote}</span>
        </div>
      </div>

      {sat && (
        <div className="flex flex-col gap-3 rounded-[8px] border border-border bg-surface p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Trees className="h-4 w-4 text-brand" aria-hidden="true" />
              <h3 className="text-[15px] font-semibold text-ink-primary">
                {m.result.compareTitle}
              </h3>
            </div>
            <span className="tabular-nums text-xs text-ink-muted">
              {sat.provider} | {sat.cache_hit ? m.result.cachedTag : m.result.liveTag} (
              {sat.latency_ms.toFixed(0)} ms)
            </span>
          </div>

          {(sat.degraded || sat.cloud_fallback) && (
            <div className="rounded-[6px] border border-review-border bg-review-bg px-3 py-2 text-xs text-review-ink">
              {sat.degraded_reason || sat.cloud_fallback_note || m.result.satelliteDegradedFallback}
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <CompositeCard
              title={m.result.baseline2020}
              windowLabel={sat.window_2020}
              imageUrl={sat.thumb_2020_url}
              cloudPct={sat.cloud_pct_2020}
              cloudFallback={sat.cloud_fallback}
              language={language}
            />
            <CompositeCard
              title={m.result.recent2026}
              windowLabel={sat.window_2026}
              imageUrl={sat.thumb_2026_url}
              cloudPct={sat.cloud_pct_2026}
              cloudFallback={sat.cloud_fallback}
              language={language}
            />
          </div>
        </div>
      )}

      <div className="flex flex-col gap-3 rounded-[8px] border border-border bg-surface p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-0.5">
            <span className="text-xs font-medium text-ink-muted">
              {m.result.fixCardDownloadOrShare}
            </span>
            <div className="flex items-center gap-2">
              <ClipboardCheck className="h-4 w-4 text-brand" aria-hidden="true" />
              <h3 className="text-[15px] font-semibold text-ink-primary">
                {result.fix_card.headline}
              </h3>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[48px] items-center gap-2 rounded-[6px] border border-border-strong bg-surface-subtle px-3 text-sm font-medium text-ink-primary hover:bg-surface"
            >
              <MessageSquareShare className="h-4 w-4 text-brand" aria-hidden="true" />
              <span>{m.result.shareWhatsapp}</span>
            </a>

            <button
              type="button"
              onClick={handlePrintFixCard}
              className="inline-flex min-h-[48px] items-center gap-2 rounded-[6px] border border-border-strong bg-surface px-3 text-sm font-medium text-ink-primary hover:bg-surface-subtle"
            >
              <Printer className="h-4 w-4 text-ink-secondary" aria-hidden="true" />
              <span>{m.result.printFixCard}</span>
            </button>

            <button
              type="button"
              onClick={handleDownloadFixCardHtml}
              className="inline-flex min-h-[48px] items-center gap-2 rounded-[6px] border border-border-strong bg-surface px-3 text-sm font-medium text-ink-primary hover:bg-surface-subtle"
            >
              <Download className="h-4 w-4 text-ink-secondary" aria-hidden="true" />
              <span>{m.result.downloadFixCard}</span>
            </button>
          </div>
        </div>

        <p className="text-sm leading-6 text-ink-secondary">{result.fix_card.summary}</p>

        <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-sm leading-6 text-ink-primary">
          {result.fix_card.steps.map((stepText, index) => (
            <li key={index}>{stepText}</li>
          ))}
        </ol>
      </div>

      {result.rc123_checklist && (
        <div className="flex flex-col gap-3 rounded-[8px] border border-review-border bg-surface p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-center gap-2">
              <FileCheck2 className="h-4 w-4 text-review-ink" aria-hidden="true" />
              <h3 className="text-[15px] font-semibold text-ink-primary">
                {result.rc123_checklist.title}
              </h3>
            </div>

            <div className="flex flex-wrap gap-2">
              {rc123WhatsappUrl && (
                <a
                  href={rc123WhatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[48px] items-center gap-2 rounded-[6px] border border-border-strong bg-surface-subtle px-3 text-sm font-medium text-ink-primary hover:bg-surface"
                >
                  <MessageSquareShare className="h-4 w-4 text-brand" aria-hidden="true" />
                  <span>{m.result.shareRc123Whatsapp}</span>
                </a>
              )}
              <button
                type="button"
                onClick={handlePrintFixCard}
                className="inline-flex min-h-[48px] items-center gap-2 rounded-[6px] border border-border-strong bg-surface px-3 text-sm font-medium text-ink-primary hover:bg-surface-subtle"
              >
                <Printer className="h-4 w-4 text-ink-secondary" aria-hidden="true" />
                <span>{m.result.printRc123}</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadFixCardHtml}
                className="inline-flex min-h-[48px] items-center gap-2 rounded-[6px] border border-border-strong bg-surface px-3 text-sm font-medium text-ink-primary hover:bg-surface-subtle"
              >
                <Download className="h-4 w-4 text-ink-secondary" aria-hidden="true" />
                <span>{m.result.downloadRc123}</span>
              </button>
            </div>
          </div>

          <p className="text-sm text-ink-secondary">{result.rc123_checklist.subtitle}</p>
          <ol className="flex flex-col gap-2">
            {result.rc123_checklist.checklist_items.map((item) => (
              <li
                key={item.step_number}
                className="rounded-[6px] border border-border bg-surface-subtle p-3 text-sm"
              >
                <p className="font-medium text-ink-primary">
                  {item.step_number}. {item.title}
                </p>
                <p className="mt-1 text-xs leading-[18px] text-ink-secondary">{item.detail}</p>
                <p className="mt-1 text-xs font-medium text-ink-muted">
                  {m.result.officeLabel}: {item.responsible_office}
                </p>
              </li>
            ))}
          </ol>
          <p className="text-xs text-ink-muted">{result.rc123_checklist.disclaimer}</p>
        </div>
      )}

      <div className="flex flex-col rounded-[8px] border border-border bg-surface">
        <button
          type="button"
          onClick={() => setTraceOpen((prev) => !prev)}
          aria-expanded={traceOpen}
          className="flex min-h-[48px] w-full items-center justify-between gap-2 px-4 py-3 text-left text-sm font-medium text-ink-primary hover:bg-surface-subtle"
        >
          <span>
            {interpolate(m.result.seeTrace, {
              assistant: BRAND.assistantName,
              count: result.trace_steps.length,
            })}
          </span>
          {traceOpen ? (
            <ChevronUp className="h-4 w-4 text-ink-secondary" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-4 w-4 text-ink-secondary" aria-hidden="true" />
          )}
        </button>

        {traceOpen && (
          <div className="flex flex-col gap-4 border-t border-border p-4">
            <div className="flex flex-col gap-2">
              {result.trace_steps.map((step) => (
                <div
                  key={step.step_id}
                  className="flex flex-col gap-1 rounded-[6px] border border-border bg-surface-subtle p-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-ink-primary">
                      L{step.level}: {step.title}
                    </span>
                    <span className="tabular-nums text-ink-muted">
                      {step.status.toUpperCase()} | {step.latency_ms.toFixed(1)} ms
                    </span>
                  </div>
                  <p className="leading-[18px] text-ink-secondary">{step.summary}</p>
                </div>
              ))}
            </div>

            {result.citations.length > 0 && (
              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-ink-primary">
                  <BookOpen className="h-3.5 w-3.5 text-atlas" aria-hidden="true" />
                  <span>{m.result.citationsTitle}</span>
                </div>
                {result.citations.map((cit, idx) => (
                  <div
                    key={`${cit.section_ref}-${idx}`}
                    className="rounded-[6px] border border-border bg-surface p-3 text-xs"
                  >
                    <p className="font-semibold text-ink-primary">
                      {cit.doc_source} ({cit.section_ref})
                    </p>
                    <p className="mt-1 leading-[18px] text-ink-secondary">{cit.snippet}</p>
                  </div>
                ))}
              </div>
            )}

            {result.geometry.normalized_geometry && (
              <div>
                <button
                  type="button"
                  onClick={() => setGeojsonOpen((prev) => !prev)}
                  className="inline-flex min-h-[48px] items-center gap-1.5 text-xs font-medium text-atlas hover:underline"
                >
                  <span>{geojsonOpen ? m.result.hideGeojson : m.result.showGeojson}</span>
                </button>
                {geojsonOpen && (
                  <pre className="mt-2 overflow-x-auto rounded-[6px] border border-border bg-surface-subtle p-3 font-mono text-xs text-ink-primary">
                    {JSON.stringify(result.geometry.normalized_geometry, null, 2)}
                  </pre>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
