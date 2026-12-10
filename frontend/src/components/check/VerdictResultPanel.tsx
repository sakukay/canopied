"use client";

import { useMemo, useRef, useState } from "react";
import {
  ArrowCounterClockwise,
  ArrowsOutSimple,
  BookOpen,
  CalendarCheck,
  CaretDown,
  ChartLineDown,
  Check,
  DotsThree,
  DownloadSimple,
  FileText,
  ImagesSquare,
  Info,
  ListChecks,
  MapPin,
  Polygon,
  Printer,
  ShieldWarning,
  TreeEvergreen,
  Warning,
  WhatsappLogo,
} from "@phosphor-icons/react";
import { Button, IconButton } from "@/components/kit/Button";
import { DialogModal } from "@/components/kit/DialogModal";
import { PopoverMenu } from "@/components/kit/PopoverMenu";
import { Tile } from "@/components/kit/Tile";
import { useToast } from "@/components/kit/ToastProvider";
import { AssistantOrb } from "@/components/shell/AssistantOrb";
import { BRAND } from "@/config/brand";
import type {
  GeoJsonGeometry,
  LanguageCode,
  LegalityTier,
  PlotAuditResult,
  VerdictType,
} from "@/lib/api";
import { formatAreaHa, formatArpDisplay, formatKg } from "@/lib/geo";
import { getRuleLabel, getToolLabel } from "@/lib/humanLabels";
import { getMessages, interpolate } from "@/lib/i18n";
import {
  buildPrintableFixCardHtml,
  buildPrintableLandReportHtml,
  buildPrintableRc123ChecklistHtml,
  downloadLandReportGeoJson,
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
  onCheckAnother?: () => void;
}

function buildOverlaySvgPoints(geometry: GeoJsonGeometry | null | undefined): string | null {
  if (!geometry) return null;
  const ring =
    geometry.type === "Polygon"
      ? geometry.coordinates[0]
      : geometry.type === "MultiPolygon"
        ? geometry.coordinates[0]?.[0]
        : null;
  if (!ring || ring.length < 3) return null;

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const pt of ring) {
    if (pt[0] < minX) minX = pt[0];
    if (pt[0] > maxX) maxX = pt[0];
    if (pt[1] < minY) minY = pt[1];
    if (pt[1] > maxY) maxY = pt[1];
  }
  const spanX = Math.max(maxX - minX, 1e-6);
  const spanY = Math.max(maxY - minY, 1e-6);
  const span = Math.max(spanX, spanY);
  const padX = (span - spanX) / 2;
  const padY = (span - spanY) / 2;

  return ring
    .map(([lon, lat]) => {
      const x = 24 + ((lon - minX + padX) / span) * 52;
      const y = 76 - ((lat - minY + padY) / span) * 52;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
}

function VerdictStatusIcon({ verdict }: { verdict: VerdictType }) {
  if (verdict === "GREEN") {
    return <Check size={28} weight="bold" aria-hidden="true" />;
  }
  if (verdict === "AMBER") {
    return <Warning size={26} weight="fill" aria-hidden="true" />;
  }
  return <ShieldWarning size={26} weight="fill" aria-hidden="true" />;
}

function SatelliteFigure({
  badgeLeft,
  badgeRight,
  alt,
  imageUrl,
  strokeColor,
  dashed,
  polyPoints,
  fallbackMessage,
}: {
  badgeLeft: string;
  badgeRight?: string;
  alt: string;
  imageUrl: string | null;
  strokeColor: string;
  dashed?: boolean;
  polyPoints: string | null;
  fallbackMessage: string;
}) {
  const [failed, setFailed] = useState(false);

  return (
    <figure>
      {imageUrl && !failed ? (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={imageUrl}
            alt={alt}
            referrerPolicy="no-referrer"
            onError={() => setFailed(true)}
          />
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="sat-overlay-svg"
            aria-hidden="true"
          >
            {polyPoints ? (
              <polygon
                points={polyPoints}
                fill="none"
                stroke={strokeColor}
                strokeWidth={dashed ? "1.3" : "1.7"}
                strokeDasharray={dashed ? "3 2" : undefined}
              />
            ) : (
              <circle
                cx="50"
                cy="50"
                r="6"
                fill={strokeColor}
                fillOpacity="0.35"
                stroke={strokeColor}
                strokeWidth="1.6"
              />
            )}
          </svg>
        </>
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-[var(--surface-2)] p-3 text-center text-xs text-[var(--muted)]">
          <ImagesSquare size={22} weight="light" aria-hidden="true" />
          <span>{fallbackMessage}</span>
        </div>
      )}
      <figcaption>
        <span>{badgeLeft}</span>
        {badgeRight ? <span>{badgeRight}</span> : null}
      </figcaption>
    </figure>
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
  onCheckAnother,
}: VerdictResultPanelProps) {
  const [enlargeOpen, setEnlargeOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [geojsonOpen, setGeojsonOpen] = useState(false);
  const moreBtnRef = useRef<HTMLButtonElement | null>(null);
  const { showToast } = useToast();

  const m = getMessages(language);
  const sat = result.satellite;
  const hdx = result.hdx;
  const wdpa = result.wdpa;

  const verdictToneClass =
    result.verdict.verdict === "AMBER"
      ? "review"
      : result.verdict.verdict === "RED"
        ? "block"
        : "";
  const humanRuleLabel = getRuleLabel(result.verdict.rule_id, language);
  const showRuleEyebrow =
    humanRuleLabel.replace(/\.+$/, "").toLowerCase() !==
    result.verdict.ui_label.replace(/\.+$/, "").toLowerCase();
  const cleanExplanation = (result.verdict.explanation_text || "").replace(
    /\.{2,}/g,
    ".",
  );

  const reportContext = {
    language,
    acres,
    roods,
    perches,
    ownerName,
    permitCode,
    legalityTier,
  };

  const polyPoints = useMemo(
    () => buildOverlaySvgPoints(result.geometry.normalized_geometry),
    [result.geometry.normalized_geometry],
  );

  const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(result.fix_card.whatsapp_text)}`;
  const rc123WhatsappUrl = result.rc123_checklist
    ? `https://wa.me/?text=${encodeURIComponent(result.rc123_checklist.whatsapp_text)}`
    : null;

  const effectiveHa = result.geometry.effective_area_ha;
  const haNumberText =
    effectiveHa !== null && Number.isFinite(effectiveHa)
      ? effectiveHa.toFixed(2)
      : "--";

  const reserveKmText =
    wdpa && wdpa.nearest_reserve_km !== null
      ? wdpa.wdpa_overlap
        ? "0.0"
        : wdpa.nearest_reserve_km.toFixed(1)
      : "--";

  const reserveLabel = wdpa?.nearest_reserve_name
    ? wdpa.wdpa_overlap
      ? `Inside ${wdpa.nearest_reserve_name}`
      : `to ${wdpa.nearest_reserve_name}`
    : m.result.reserveDistance;

  const forest2020Value =
    sat?.jrc_2020_forest === true
      ? m.result.forestIn2020
      : sat?.jrc_2020_forest === false
        ? m.result.nonForestIn2020
        : m.result.unverified2020;

  const lossNumberText =
    sat && sat.post_2020_loss_ha !== null
      ? sat.post_2020_loss_ha.toFixed(2)
      : "--";

  const clearingChipLabel =
    sat && sat.post_2020_loss_ha !== null
      ? Boolean(wdpa?.wdpa_overlap) && sat.post_2020_loss_ha === 0
        ? m.result.insideReserveZeroClearedChip
        : interpolate(m.result.clearedPost2020Chip, {
            loss: sat.post_2020_loss_ha.toFixed(2),
          })
      : sat?.window_2026 || "Last 6 months";

  const cloudAvg =
    sat && sat.cloud_pct_2020 !== null && sat.cloud_pct_2026 !== null
      ? Math.round((sat.cloud_pct_2020 + sat.cloud_pct_2026) / 2)
      : sat?.cloud_pct_2026 ?? sat?.cloud_pct_2020 ?? null;

  const satFallbackText = sat?.cloud_fallback
    ? m.result.cloudFallbackMsg
    : m.result.previewUnavailableMsg;

  function handleDownloadGeojson() {
    downloadLandReportGeoJson(result, reportContext);
    showToast("Land report downloaded (.geojson)", "check-circle");
  }

  function handlePrintLandReport() {
    const html = buildPrintableLandReportHtml(result, reportContext);
    printHtmlDocument(html, "land-report-summary.html");
  }

  function handlePrintFixCard() {
    const html = buildPrintableFixCardHtml(result, reportContext);
    printHtmlDocument(html, "fix-card.html");
  }

  function handlePrintRc123() {
    const html = buildPrintableRc123ChecklistHtml(result, reportContext);
    printHtmlDocument(html, "form-rc123-checklist.html");
  }

  return (
    <div className="pane" aria-label="Plot verification result">
      <div className={`verdict-big ${verdictToneClass}`.trim()}>
        <span className="vi">
          <VerdictStatusIcon verdict={result.verdict.verdict} />
        </span>
        <div>
          {showRuleEyebrow ? (
            <span className="text-xs font-semibold uppercase tracking-[0.04em] opacity-85">
              {humanRuleLabel}
            </span>
          ) : null}
          <h2>{result.verdict.ui_label}</h2>
        </div>
        {cleanExplanation ? <p>{cleanExplanation}</p> : null}
        <div className="precheck">
          <Info size={16} weight="light" className="shrink-0" aria-hidden="true" />
          <span>{result.watermarked_notice}</span>
        </div>
      </div>

      <div className="grid gap-1.5">
        <div className="btnrow">
          <Button
            variant="lime"
            split
            splitIcon={<DownloadSimple size={17} weight="regular" />}
            onClick={handleDownloadGeojson}
          >
            {m.result.downloadLandReport}
          </Button>
          <Button
            variant="line"
            onClick={handlePrintLandReport}
          >
            <Printer size={17} weight="light" aria-hidden="true" />
            <span>{m.result.printLandReport}</span>
          </Button>
          <button
            ref={moreBtnRef}
            type="button"
            className="btn btn-line btn-sm self-center"
            aria-haspopup="menu"
            aria-expanded={moreOpen}
            onClick={() => setMoreOpen((prev) => !prev)}
          >
            <DotsThree size={18} weight="bold" aria-hidden="true" />
            <span>{m.result.moreActions}</span>
          </button>
        </div>
        <span className="small">
          Share this map file with your buyer for EU export checking.
        </span>
      </div>

      <div className="rtiles">
        <Tile
          icon={<Polygon size={19} weight="light" />}
          value={haNumberText}
          unit="ha"
          label={
            result.deed_area_ha
              ? formatArpDisplay(acres, roods, perches, effectiveHa)
              : `Mapped area (${formatAreaHa(effectiveHa)})`
          }
        />
        <Tile
          icon={<TreeEvergreen size={19} weight="light" />}
          value={reserveKmText}
          unit="km"
          label={reserveLabel}
        />
        <Tile
          icon={<CalendarCheck size={19} weight="light" />}
          value={forest2020Value}
          className="[&_.tv]:text-[20px]"
          label={m.result.baseline2020}
        />
        <Tile
          icon={<ChartLineDown size={19} weight="light" />}
          value={lossNumberText}
          unit="ha"
          label={m.result.baselineLoss}
        />
      </div>

      <div className="rcard">
        <h3>
          <MapPin size={20} weight="light" className="rcard-icon" aria-hidden="true" />
          <span>
            {hdx?.in_sri_lanka
              ? `${hdx.gn_division || "--"}, ${hdx.district || "--"}`
              : m.result.outsideSriLanka}
          </span>
        </h3>
        <span className="small -mt-1.5">
          {hdx?.in_sri_lanka
            ? interpolate(m.result.dsDivisionSuffix, { ds: hdx.ds_division || "--" })
            : hdx?.message || m.result.verifyCoords}
        </span>
      </div>

      {sat ? (
        <div className="rcard">
          <h3>
            <ImagesSquare
              size={20}
              weight="light"
              className="rcard-icon"
              aria-hidden="true"
            />
            <span>{m.result.compareTitle}</span>
            <IconButton
              flat
              sm
              className="ml-auto"
              onClick={() => setEnlargeOpen(true)}
              aria-label="Enlarge satellite comparison"
              title="Enlarge"
            >
              <ArrowsOutSimple size={16} weight="light" aria-hidden="true" />
            </IconButton>
          </h3>

          {(sat.degraded || sat.cloud_fallback) ? (
            <div className="rounded-[12px] bg-[var(--review-bg)] px-3 py-2 text-xs text-[var(--review)]">
              {sat.degraded_reason ||
                sat.cloud_fallback_note ||
                m.result.satelliteDegradedFallback}
            </div>
          ) : null}

          <div className="rsat">
            <SatelliteFigure
              key={`2020-${sat.thumb_2020_url ?? "none"}`}
              badgeLeft={m.result.baseline2020}
              badgeRight={sat.window_2020 || "Jul to Dec"}
              alt={m.result.baseline2020}
              imageUrl={sat.thumb_2020_url}
              strokeColor="#FFFFFF"
              dashed
              polyPoints={polyPoints}
              fallbackMessage={satFallbackText}
            />
            <SatelliteFigure
              key={`2026-${sat.thumb_2026_url ?? "none"}`}
              badgeLeft={m.result.recent2026}
              badgeRight={clearingChipLabel}
              alt={m.result.recent2026}
              imageUrl={sat.thumb_2026_url}
              strokeColor="#C9F24B"
              polyPoints={polyPoints}
              fallbackMessage={satFallbackText}
            />
          </div>

          <span className="small">
            {cloudAvg !== null
              ? `Cloud-free Sentinel-2 (10m) images · ${cloudAvg}% cloud`
              : "Sentinel-2 (10m) · 6-month composites"}
          </span>
        </div>
      ) : null}

      <div className="lim">
        <span>{m.result.rrislCapacity}</span>
        <b className="num">
          {result.rrisl_capacity
            ? `up to ${formatKg(result.rrisl_capacity.normal_annual_capacity_kg)}`
            : "--"}
        </b>
      </div>

      <div className="rcard">
        <h3>
          <ListChecks
            size={20}
            weight="light"
            className="rcard-icon"
            aria-hidden="true"
          />
          <span>{m.result.fixCardDownloadOrShare}</span>
        </h3>
        <p className="small m-0">{result.fix_card.summary}</p>
        <ol>
          {result.fix_card.steps.map((stepText, idx) => (
            <li key={idx}>{stepText}</li>
          ))}
        </ol>
        <div className="btnrow">
          <a
            href={whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-dark btn-sm"
          >
            <WhatsappLogo size={16} weight="light" aria-hidden="true" />
            <span>{m.result.shareWhatsapp}</span>
          </a>
          <Button variant="line" size="sm" onClick={handlePrintFixCard}>
            <Printer size={16} weight="light" aria-hidden="true" />
            <span>{m.result.printFixCard}</span>
          </Button>
        </div>
      </div>

      {result.rc123_checklist ? (
        <div className="rcard">
          <h3>
            <FileText
              size={20}
              weight="light"
              className="rcard-icon"
              aria-hidden="true"
            />
            <span>{result.rc123_checklist.title}</span>
          </h3>
          <p className="small m-0">{result.rc123_checklist.subtitle}</p>
          <ol>
            {result.rc123_checklist.checklist_items.map((item) => (
              <li key={item.step_number}>
                <b>{item.title}:</b> {item.detail}{" "}
                <span className="small">
                  ({m.result.officeLabel}: {item.responsible_office})
                </span>
              </li>
            ))}
          </ol>
          <p className="small m-0">{result.rc123_checklist.disclaimer}</p>
          <div className="btnrow">
            {rc123WhatsappUrl ? (
              <a
                href={rc123WhatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-dark btn-sm"
              >
                <WhatsappLogo size={16} weight="light" aria-hidden="true" />
                <span>{m.result.shareRc123Whatsapp}</span>
              </a>
            ) : null}
            <Button variant="line" size="sm" onClick={handlePrintRc123}>
              <Printer size={16} weight="light" aria-hidden="true" />
              <span>{m.result.printRc123}</span>
            </Button>
          </div>
        </div>
      ) : null}

      <details className="trace">
        <summary>
          <AssistantOrb size="xs" />
          <span>
            {interpolate(m.result.seeTrace, {
              assistant: BRAND.assistantName,
              count: result.trace_steps.length,
            })}
          </span>
          <CaretDown
            size={15}
            weight="light"
            className="trace-chevron"
            aria-hidden="true"
          />
        </summary>
        <div className="grid gap-3 px-3 pb-3">
          <ol>
            {result.trace_steps.map((step, idx) => (
              <li key={`${step.step_id || "step"}-${idx}`}>
                <b>{getToolLabel(step.tool, language)}</b>
                {step.summary ? ` - ${step.summary}` : ""}
              </li>
            ))}
          </ol>

          {result.citations.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {result.citations.map((cit, idx) => (
                <span key={`${cit.section_ref}-${idx}`} className="src">
                  <BookOpen size={13} weight="light" aria-hidden="true" />
                  <span>
                    {cit.doc_source} ({cit.section_ref})
                  </span>
                </span>
              ))}
            </div>
          ) : null}

          {result.geometry.normalized_geometry ? (
            <div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setGeojsonOpen((prev) => !prev)}
              >
                {geojsonOpen ? m.result.hideGeojson : m.result.showGeojson}
              </button>
              {geojsonOpen ? (
                <pre className="mt-2 overflow-x-auto rounded-[12px] bg-[var(--surface-2)] p-3 font-mono text-xs text-[var(--ink)]">
                  {JSON.stringify(result.geometry.normalized_geometry, null, 2)}
                </pre>
              ) : null}
            </div>
          ) : null}
        </div>
      </details>

      {onCheckAnother ? (
        <Button variant="ghost" onClick={onCheckAnother}>
          <ArrowCounterClockwise size={17} weight="light" aria-hidden="true" />
          <span>{m.result.checkAnother}</span>
        </Button>
      ) : null}

      <PopoverMenu
        open={moreOpen}
        anchorRef={moreBtnRef}
        onClose={() => setMoreOpen(false)}
        side="bottom-left"
        ariaLabel={m.result.moreActions}
      >
        <a
          href={whatsappUrl}
          target="_blank"
          rel="noopener noreferrer"
          role="menuitem"
          onClick={() => setMoreOpen(false)}
        >
          <WhatsappLogo size={17} weight="light" aria-hidden="true" />
          <span>{m.result.shareWhatsapp}</span>
        </a>
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            setMoreOpen(false);
            handlePrintLandReport();
          }}
        >
          <Printer size={17} weight="light" aria-hidden="true" />
          <span>{m.result.printLandReport}</span>
        </button>
      </PopoverMenu>

      {sat ? (
        <DialogModal
          open={enlargeOpen}
          onClose={() => setEnlargeOpen(false)}
          title={m.result.enlargeTitle}
          wide
        >
          <div className="rsat">
            <SatelliteFigure
              key={`enlarge-2020-${sat.thumb_2020_url ?? "none"}`}
              badgeLeft={m.result.baseline2020}
              badgeRight={sat.window_2020 || undefined}
              alt={m.result.baseline2020}
              imageUrl={sat.thumb_2020_url}
              strokeColor="#FFFFFF"
              dashed
              polyPoints={polyPoints}
              fallbackMessage={satFallbackText}
            />
            <SatelliteFigure
              key={`enlarge-2026-${sat.thumb_2026_url ?? "none"}`}
              badgeLeft={m.result.recent2026}
              badgeRight={clearingChipLabel}
              alt={m.result.recent2026}
              imageUrl={sat.thumb_2026_url}
              strokeColor="#C9F24B"
              polyPoints={polyPoints}
              fallbackMessage={satFallbackText}
            />
          </div>
          <span className="small">
            {cloudAvg !== null
              ? `Cloud-free Sentinel-2 (10m) images · ${cloudAvg}% cloud`
              : "Sentinel-2 (10m) · 6-month composites"}
          </span>
        </DialogModal>
      ) : null}
    </div>
  );
}
