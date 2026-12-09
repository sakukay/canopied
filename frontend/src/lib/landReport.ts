import { BRAND } from "@/config/brand";
import type { GeoJsonGeometry, LanguageCode, LegalityTier, PlotAuditResult } from "@/lib/api";
import {
  formatAreaHa,
  formatArpDisplay,
  formatKg,
  formatReserveDistance,
} from "@/lib/geo";
import { getMessages } from "@/lib/i18n";
import { getRuleLabel } from "@/lib/humanLabels";
import type { WatchPlotRecord } from "@/lib/sampleWatchData";

export const WATERMARK_EN = "Pre-check only. Your buyer completes the EU export check.";
export const GIS_ATTRIBUTION =
  "Esri, Maxar, Earthstar Geographics, OpenStreetMap, EU JRC, WDPA, HDX";

export interface LandReportContext {
  language: LanguageCode;
  acres?: number | null;
  roods?: number | null;
  perches?: number | null;
  ownerName?: string | null;
  permitCode?: string | null;
  legalityTier?: LegalityTier;
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function buildFileSlug(result: PlotAuditResult): string {
  const gn = (result.hdx?.gn_division || "plot")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const dateStr = new Date().toISOString().slice(0, 10);
  return `${gn || "plot"}-${dateStr}`;
}

export function buildLandReportGeoJson(
  result: PlotAuditResult,
  context: LandReportContext,
): Record<string, unknown> {
  const geometry = result.geometry.normalized_geometry;
  const areaDisplay = result.deed_area_ha
    ? formatArpDisplay(
        context.acres,
        context.roods,
        context.perches,
        result.geometry.effective_area_ha,
      )
    : formatAreaHa(result.geometry.effective_area_ha);

  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        geometry,
        properties: {
          generated_by: BRAND.appName,
          report_type: "pre_check_land_report",
          watermark: result.watermarked_notice || WATERMARK_EN,
          rule_pack_id: result.verdict.rule_pack_id,
          verdict: result.verdict.verdict,
          rule_id: result.verdict.rule_id,
          ui_label: result.verdict.ui_label,
          legality_tier: context.legalityTier ?? null,
          effective_area_ha: result.geometry.effective_area_ha,
          area_display: areaDisplay,
          deed_area_ha: result.deed_area_ha,
          country: "LK",
          province: result.hdx?.province ?? null,
          district: result.hdx?.district ?? null,
          ds_division: result.hdx?.ds_division ?? null,
          gn_division: result.hdx?.gn_division ?? null,
          adm4_pcode: result.hdx?.adm4_pcode ?? null,
          permit_code: result.permit?.raw_code ?? (context.permitCode || null),
          wdpa_overlap: result.wdpa?.wdpa_overlap ?? null,
          nearest_reserve_name: result.wdpa?.nearest_reserve_name ?? null,
          nearest_reserve_km: result.wdpa?.nearest_reserve_km ?? null,
          jrc_2020_forest: result.satellite?.jrc_2020_forest ?? null,
          post_2020_loss_ha: result.satellite?.post_2020_loss_ha ?? null,
          rrisl_normal_annual_capacity_kg:
            result.rrisl_capacity?.normal_annual_capacity_kg ?? null,
          rrisl_ceiling_annual_capacity_kg:
            result.rrisl_capacity?.ceiling_annual_capacity_kg ?? null,
          attribution: GIS_ATTRIBUTION,
          generated_at_utc: new Date().toISOString(),
        },
      },
    ],
  };
}

export function downloadBlobFile(content: string, filename: string, mimeType: string): void {
  if (typeof document === "undefined") return;
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export function downloadLandReportGeoJson(
  result: PlotAuditResult,
  context: LandReportContext,
): void {
  const payload = buildLandReportGeoJson(result, context);
  const jsonText = JSON.stringify(payload, null, 2);
  downloadBlobFile(jsonText, `${buildFileSlug(result)}-land-report.geojson`, "application/geo+json");
}

function getVerdictBannerStyle(verdict: PlotAuditResult["verdict"]["verdict"]): {
  bg: string;
  border: string;
  ink: string;
  badge: string;
} {
  if (verdict === "GREEN") {
    return { bg: "#ECFDF3", border: "#86EFAC", ink: "#14532D", badge: "PASS" };
  }
  if (verdict === "AMBER") {
    return { bg: "#FEFCE8", border: "#FCD34D", ink: "#854D0E", badge: "REVIEW" };
  }
  return { bg: "#FEF2F2", border: "#FCA5A5", ink: "#991B1B", badge: "BLOCK" };
}

function baseDocumentShell(language: LanguageCode, title: string, bodyHtml: string): string {
  return `<!DOCTYPE html>
<html lang="${escapeHtml(language)}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 24px;
      background: #F7F8F6;
      color: #111C16;
      font-family: Inter, "Noto Sans Sinhala", "Noto Sans Tamil", system-ui, -apple-system, sans-serif;
      font-size: 14px;
      line-height: 1.5;
    }
    .sheet {
      max-width: 820px;
      margin: 0 auto;
      background: #FFFFFF;
      border: 1px solid #D6DDD5;
      border-radius: 8px;
      padding: 24px;
    }
    .watermark {
      border: 1px solid #B4C0B3;
      background: #EEF1EC;
      color: #111C16;
      padding: 10px 12px;
      border-radius: 6px;
      font-size: 12px;
      font-weight: 600;
      margin-bottom: 16px;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 12px;
      border-bottom: 1px solid #D6DDD5;
      padding-bottom: 12px;
      margin-bottom: 16px;
    }
    .brand { font-size: 13px; font-weight: 600; color: #14532D; }
    h1 { margin: 4px 0 0 0; font-size: 20px; line-height: 1.3; }
    h2 { margin: 18px 0 8px 0; font-size: 15px; color: #111C16; }
    .meta { font-size: 12px; color: #5C6D63; }
    .verdict {
      padding: 14px;
      border-radius: 8px;
      border: 1px solid;
      margin-bottom: 16px;
    }
    .badge {
      display: inline-block;
      padding: 2px 8px;
      border-radius: 4px;
      color: #FFFFFF;
      font-size: 11px;
      font-weight: 700;
      margin-right: 8px;
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
      gap: 10px;
      margin-bottom: 16px;
    }
    .card {
      border: 1px solid #D6DDD5;
      border-radius: 6px;
      padding: 10px 12px;
      background: #FFFFFF;
    }
    .card-label { font-size: 11px; color: #5C6D63; display: block; margin-bottom: 2px; }
    .card-val { font-size: 14px; font-weight: 600; font-variant-numeric: tabular-nums; }
    ol { margin: 8px 0 0 0; padding-left: 20px; }
    li { margin-bottom: 6px; }
    .rc-item {
      border: 1px solid #D6DDD5;
      background: #F7F8F6;
      border-radius: 6px;
      padding: 8px 10px;
      margin-bottom: 8px;
    }
    .footer {
      margin-top: 18px;
      padding-top: 12px;
      border-top: 1px solid #D6DDD5;
      font-size: 11px;
      color: #5C6D63;
    }
    @media print {
      body { background: #FFFFFF; padding: 0; }
      .sheet { border: none; padding: 0; max-width: 100%; }
    }
  </style>
</head>
<body>
  <main class="sheet">
    ${bodyHtml}
  </main>
</body>
</html>`;
}

export function buildPrintableLandReportHtml(
  result: PlotAuditResult,
  context: LandReportContext,
): string {
  const m = getMessages(context.language);
  const vStyle = getVerdictBannerStyle(result.verdict.verdict);
  const watermark = result.watermarked_notice || WATERMARK_EN;
  const humanRuleLabel = getRuleLabel(result.verdict.rule_id, context.language);

  const areaStr = result.deed_area_ha
    ? formatArpDisplay(
        context.acres,
        context.roods,
        context.perches,
        result.geometry.effective_area_ha,
      )
    : formatAreaHa(result.geometry.effective_area_ha);

  const hdxText = result.hdx?.in_sri_lanka
    ? `${result.hdx.gn_division || "--"}, ${result.hdx.ds_division || "--"}, ${result.hdx.district || "--"}`
    : result.hdx?.error_code || m.result.outsideSriLanka;

  const wdpaText = result.wdpa
    ? formatReserveDistance(
        result.wdpa.nearest_reserve_km,
        result.wdpa.nearest_reserve_name,
        result.wdpa.wdpa_overlap,
      )
    : "--";

  const baselineText =
    result.satellite?.jrc_2020_forest === true
      ? m.result.forestIn2020
      : result.satellite?.jrc_2020_forest === false
        ? m.result.nonForestIn2020
        : m.result.unverified2020;

  const lossText =
    result.satellite && result.satellite.post_2020_loss_ha !== null
      ? `${result.satellite.post_2020_loss_ha.toFixed(2)} ha`
      : "--";

  const rrislText = result.rrisl_capacity
    ? `${formatKg(result.rrisl_capacity.normal_annual_capacity_kg)} normal max (1,500 * ha) / ${formatKg(result.rrisl_capacity.ceiling_annual_capacity_kg)} ceiling (2,500 * ha)`
    : "--";

  const stepsHtml = result.fix_card.steps.map((s) => `<li>${escapeHtml(s)}</li>`).join("");

  const rcHtml = result.rc123_checklist
    ? `<h2>${escapeHtml(result.rc123_checklist.title)}</h2>
       <p class="meta">${escapeHtml(result.rc123_checklist.subtitle)}</p>
       ${result.rc123_checklist.checklist_items
         .map(
           (item) => `<div class="rc-item">
             <strong>${item.step_number}. ${escapeHtml(item.title)}</strong><br />
             <span>${escapeHtml(item.detail)}</span><br />
             <span class="meta">${escapeHtml(m.result.officeLabel)}: ${escapeHtml(item.responsible_office)}</span>
           </div>`,
         )
         .join("")}
       <p class="meta">${escapeHtml(result.rc123_checklist.disclaimer)}</p>`
    : "";

  const body = `
    <div class="watermark">${escapeHtml(watermark)}</div>
    <div class="header">
      <div>
        <div class="brand">${escapeHtml(BRAND.appName)} | ${escapeHtml(m.check.title)}</div>
        <h1>${escapeHtml(result.verdict.ui_label)}</h1>
      </div>
      <div class="meta">${escapeHtml(new Date().toISOString().slice(0, 16).replace("T", " "))} UTC</div>
    </div>

    <div class="verdict" style="background:${vStyle.bg};border-color:${vStyle.border};color:${vStyle.ink};">
      <div><span class="badge" style="background:${vStyle.ink};">${escapeHtml(vStyle.badge)}</span><strong>${escapeHtml(humanRuleLabel)}</strong></div>
      <p style="margin:8px 0 0 0;">${escapeHtml(result.verdict.explanation_text || "")}</p>
    </div>

    <div class="grid">
      <div class="card">
        <span class="card-label">${escapeHtml(m.result.mappedArea)}</span>
        <span class="card-val">${escapeHtml(areaStr)}</span>
      </div>
      <div class="card">
        <span class="card-label">${escapeHtml(m.result.locationHdx)}</span>
        <span class="card-val">${escapeHtml(hdxText)}</span>
      </div>
      <div class="card">
        <span class="card-label">${escapeHtml(m.result.reserveDistance)}</span>
        <span class="card-val">${escapeHtml(wdpaText)}</span>
      </div>
      <div class="card">
        <span class="card-label">${escapeHtml(m.result.baselineLoss)}</span>
        <span class="card-val">${escapeHtml(baselineText)} (${escapeHtml(lossText)})</span>
      </div>
      <div class="card" style="grid-column: 1 / -1;">
        <span class="card-label">${escapeHtml(m.result.rrislCapacity)}</span>
        <span class="card-val">${escapeHtml(rrislText)}</span>
      </div>
    </div>

    <h2>${escapeHtml(result.fix_card.headline)}</h2>
    <p>${escapeHtml(result.fix_card.summary)}</p>
    <ol>${stepsHtml}</ol>

    ${rcHtml}

    <div class="watermark" style="margin-top:16px;margin-bottom:0;">${escapeHtml(watermark)}</div>
    <div class="footer">
      Rule-pack: ${escapeHtml(result.verdict.rule_pack_id)} | Map & GIS data: ${escapeHtml(GIS_ATTRIBUTION)}
    </div>
  `;

  return baseDocumentShell(context.language, `${BRAND.appName} Land Report`, body);
}

export function buildPrintableFixCardHtml(
  result: PlotAuditResult,
  context: LandReportContext,
): string {
  const m = getMessages(context.language);
  const watermark = result.fix_card.watermark_notice || result.watermarked_notice || WATERMARK_EN;
  const humanRuleLabel = getRuleLabel(result.verdict.rule_id, context.language);
  const stepsHtml = result.fix_card.steps.map((s) => `<li>${escapeHtml(s)}</li>`).join("");

  const rcHtml = result.rc123_checklist
    ? `<h2>${escapeHtml(result.rc123_checklist.title)}</h2>
       <p class="meta">${escapeHtml(result.rc123_checklist.subtitle)}</p>
       ${result.rc123_checklist.checklist_items
         .map(
           (item) => `<div class="rc-item">
             <strong>${item.step_number}. ${escapeHtml(item.title)}</strong><br />
             <span>${escapeHtml(item.detail)}</span><br />
             <span class="meta">${escapeHtml(m.result.officeLabel)}: ${escapeHtml(item.responsible_office)}</span>
           </div>`,
         )
         .join("")}
       <p class="meta">${escapeHtml(result.rc123_checklist.disclaimer)}</p>`
    : "";

  const body = `
    <div class="watermark">${escapeHtml(watermark)}</div>
    <div class="header">
      <div>
        <div class="brand">${escapeHtml(BRAND.appName)} | ${escapeHtml(humanRuleLabel)}</div>
        <h1>${escapeHtml(result.fix_card.headline)}</h1>
      </div>
      <div class="meta">${escapeHtml(new Date().toISOString().slice(0, 10))}</div>
    </div>
    <p>${escapeHtml(result.fix_card.summary)}</p>
    <ol>${stepsHtml}</ol>
    ${rcHtml}
    <div class="footer">${escapeHtml(watermark)}</div>
  `;

  return baseDocumentShell(context.language, `${BRAND.appName} Fix Card`, body);
}

export function printHtmlDocument(html: string, fallbackFilename: string): void {
  if (typeof document === "undefined") return;
  try {
    const iframe = document.createElement("iframe");
    iframe.style.position = "fixed";
    iframe.style.right = "0";
    iframe.style.bottom = "0";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "0";
    iframe.setAttribute("aria-hidden", "true");
    iframe.srcdoc = html;

    const cleanup = () => {
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
    };

    iframe.onload = () => {
      try {
        const win = iframe.contentWindow;
        if (!win) {
          cleanup();
          downloadBlobFile(html, fallbackFilename, "text/html;charset=utf-8");
          return;
        }
        win.onafterprint = cleanup;
        win.focus();
        win.print();
        setTimeout(cleanup, 60_000);
      } catch {
        cleanup();
        downloadBlobFile(html, fallbackFilename, "text/html;charset=utf-8");
      }
    };

    document.body.appendChild(iframe);
  } catch {
    downloadBlobFile(html, fallbackFilename, "text/html;charset=utf-8");
  }
}

export interface WatchPlotReportInput {
  id: string;
  plotRef: string;
  farmerName: string;
  district: string;
  gnDivision: string;
  dsDivision: string;
  areaHa: number;
  arpDisplay: string;
  permitCode: string | null;
  geometry: GeoJsonGeometry;
  wdpaOverlap: boolean;
  nearestReserveKm: number;
  nearestReserveName: string;
  baseline2020Forest: boolean;
  post2020LossHa: number;
  verdict: "GREEN" | "AMBER" | "RED";
  verdictRuleId: string;
  uiLabel: string;
  explanation: string;
  replantingConfirmed: boolean;
}

export function buildWatchPlotGeoJson(plot: WatchPlotReportInput): Record<string, unknown> {
  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        geometry: plot.geometry,
        properties: {
          generated_by: BRAND.appName,
          plot_id: plot.id,
          plot_ref: plot.plotRef,
          CountryOfProduction: "LK",
          Area: Math.round(Math.max(0, plot.areaHa) * 10000) / 10000,
          area_ha: Math.round(Math.max(0, plot.areaHa) * 10000) / 10000,
          district: plot.district,
          gn_division: plot.gnDivision,
          verdict: plot.replantingConfirmed && plot.verdict === "AMBER" ? "GREEN" : plot.verdict,
          rule_id: plot.verdictRuleId,
          wdpa_overlap: plot.wdpaOverlap,
          nearest_reserve_name: plot.nearestReserveName,
          nearest_reserve_km: plot.nearestReserveKm,
          post_2020_loss_ha: plot.post2020LossHa,
          attribution: GIS_ATTRIBUTION,
          generated_at_utc: new Date().toISOString(),
        },
      },
    ],
  };
}

export function buildPrintableWatchPlotReportHtml(
  plot: WatchPlotReportInput,
  groupName: string,
  language: LanguageCode = "en",
): string {
  const effectiveVerdict =
    plot.replantingConfirmed && plot.verdict === "AMBER" ? "GREEN" : plot.verdict;
  const vStyle = getVerdictBannerStyle(effectiveVerdict);
  const humanRuleLabel = getRuleLabel(plot.verdictRuleId, language);
  const reserveText = plot.wdpaOverlap
    ? `Inside ${plot.nearestReserveName}`
    : `${plot.nearestReserveKm.toFixed(1)} km from ${plot.nearestReserveName}`;
  const headline = plot.replantingConfirmed
    ? "Replanting confirmed. Ready to keep selling."
    : plot.uiLabel || humanRuleLabel;

  const body = `
    <div class="header" style="border-bottom:3px solid #C9F24B;">
      <div>
        <div class="brand" style="color:#123524;">${escapeHtml(BRAND.appName)} | Forest Watch Plot Report</div>
        <h1>${escapeHtml(plot.plotRef)}</h1>
        <div class="meta">${escapeHtml(groupName)}</div>
      </div>
      <div class="meta">${escapeHtml(new Date().toISOString().slice(0, 16).replace("T", " "))} UTC</div>
    </div>

    <div class="verdict" style="background:${vStyle.bg};border-color:${vStyle.border};color:${vStyle.ink};">
      <div><span class="badge" style="background:${vStyle.ink};">${escapeHtml(vStyle.badge)}</span><strong>${escapeHtml(headline)}</strong></div>
      <p style="margin:8px 0 0 0;">${escapeHtml(plot.explanation || humanRuleLabel)}</p>
    </div>

    <div class="grid">
      <div class="card">
        <span class="card-label">Farmer or estate</span>
        <span class="card-val">${escapeHtml(plot.farmerName)}</span>
      </div>
      <div class="card">
        <span class="card-label">Village / division</span>
        <span class="card-val">${escapeHtml(plot.gnDivision)}${plot.dsDivision ? `, ${escapeHtml(plot.dsDivision)}` : ""}, ${escapeHtml(plot.district)}</span>
      </div>
      <div class="card">
        <span class="card-label">Mapped size</span>
        <span class="card-val">${escapeHtml(plot.arpDisplay || formatAreaHa(plot.areaHa))}</span>
      </div>
      <div class="card">
        <span class="card-label">Protected forest</span>
        <span class="card-val">${escapeHtml(reserveText)}</span>
      </div>
      <div class="card">
        <span class="card-label">Forest lost since 2020</span>
        <span class="card-val">${escapeHtml(plot.post2020LossHa.toFixed(2))} ha</span>
      </div>
      <div class="card">
        <span class="card-label">Rubber permit</span>
        <span class="card-val">${escapeHtml(plot.permitCode || "Not added")}</span>
      </div>
    </div>

    <div class="footer">
      Check finding: ${escapeHtml(humanRuleLabel)} | Map & GIS data: ${escapeHtml(GIS_ATTRIBUTION)}
    </div>
  `;

  return baseDocumentShell(language, `${BRAND.appName} Plot Report - ${plot.plotRef}`, body);
}

export interface WatchdogSummaryRow {
  reserveName: string;
  inside: number;
  within3Km: number;
  from3To10Km: number;
  over10Km: number;
}

export interface WatchdogSummaryData {
  batchName: string;
  checkedLabel: string;
  totalPlots: number;
  rows: WatchdogSummaryRow[];
  nearPlots: {
    plotRef: string;
    gnDivision: string;
    district: string;
    distanceText: string;
    reserveName: string;
  }[];
}

export function buildWatchdogSummaryData(
  batchName: string,
  checkedLabel: string,
  plots: Pick<
    WatchPlotRecord,
    | "plotRef"
    | "gnDivision"
    | "district"
    | "wdpaOverlap"
    | "nearestReserveKm"
    | "nearestReserveName"
    | "removedFromShipment"
  >[],
): WatchdogSummaryData {
  const active = plots.filter((p) => !p.removedFromShipment);
  const byReserve = new Map<string, WatchdogSummaryRow>();

  for (const plot of active) {
    const reserveName = plot.nearestReserveName || "Sri Lanka Protected Reserve";
    const row = byReserve.get(reserveName) ?? {
      reserveName,
      inside: 0,
      within3Km: 0,
      from3To10Km: 0,
      over10Km: 0,
    };
    if (plot.wdpaOverlap || plot.nearestReserveKm <= 0) {
      row.inside += 1;
    } else if (plot.nearestReserveKm <= 3) {
      row.within3Km += 1;
    } else if (plot.nearestReserveKm <= 10) {
      row.from3To10Km += 1;
    } else {
      row.over10Km += 1;
    }
    byReserve.set(reserveName, row);
  }

  const nearPlots = active
    .filter((p) => p.wdpaOverlap || p.nearestReserveKm <= 3)
    .map((p) => ({
      plotRef: p.plotRef,
      gnDivision: p.gnDivision,
      district: p.district,
      distanceText:
        p.wdpaOverlap || p.nearestReserveKm <= 0
          ? "inside"
          : `${p.nearestReserveKm.toFixed(1)} km from`,
      reserveName: p.nearestReserveName || "Sri Lanka Protected Reserve",
    }));

  return {
    batchName,
    checkedLabel,
    totalPlots: active.length,
    rows: Array.from(byReserve.values()),
    nearPlots,
  };
}

export function buildWatchdogSummaryPlainText(summary: WatchdogSummaryData): string {
  const lines = [
    "Forest Department and RDD summary",
    `${summary.batchName} | ${summary.totalPlots} plots | checked ${summary.checkedLabel}`,
    "No farmer names, ID numbers or phone numbers in this summary.",
    "",
    "Protected forest | Inside | Within 3 km | 3-10 km | Over 10 km",
    ...summary.rows.map(
      (r) => `${r.reserveName} | ${r.inside} | ${r.within3Km} | ${r.from3To10Km} | ${r.over10Km}`,
    ),
  ];
  if (summary.nearPlots.length > 0) {
    lines.push("", "Plots inside or within 3 km:");
    for (const p of summary.nearPlots) {
      lines.push(`- ${p.plotRef} | ${p.gnDivision}, ${p.district} | ${p.distanceText} ${p.reserveName}`);
    }
  }
  return lines.join("\n");
}

export function buildPrintableWatchdogSummaryHtml(
  summary: WatchdogSummaryData,
  language: LanguageCode = "en",
): string {
  const rowsHtml = summary.rows.length
    ? summary.rows
        .map(
          (r) =>
            `<tr><td>${escapeHtml(r.reserveName)}</td><td style="text-align:right;">${r.inside}</td><td style="text-align:right;">${r.within3Km}</td><td style="text-align:right;">${r.from3To10Km}</td><td style="text-align:right;">${r.over10Km}</td></tr>`,
        )
        .join("")
    : `<tr><td colspan="5">No active plots in this group.</td></tr>`;

  const nearHtml = summary.nearPlots.length
    ? `<h2>Plots inside or within 3 km</h2>
       <ul>${summary.nearPlots
         .map(
           (p) =>
             `<li>${escapeHtml(p.plotRef)} | ${escapeHtml(p.gnDivision)}, ${escapeHtml(p.district)} | ${escapeHtml(p.distanceText)} ${escapeHtml(p.reserveName)}</li>`,
         )
         .join("")}</ul>`
    : "";

  const body = `
    <div class="header" style="border-bottom:3px solid #C9F24B;">
      <div>
        <div class="brand" style="color:#123524;">${escapeHtml(BRAND.appName)} | Forest Department and RDD summary</div>
        <h1>${escapeHtml(summary.batchName)}</h1>
        <div class="meta">${summary.totalPlots} plots | checked ${escapeHtml(summary.checkedLabel)}</div>
      </div>
      <div class="meta">${escapeHtml(new Date().toISOString().slice(0, 10))}</div>
    </div>
    <div class="watermark" style="background:#E2F3E9;border-color:#11784C;color:#11784C;">
      No farmer names, ID numbers or phone numbers in this summary.
    </div>
    <table style="width:100%;border-collapse:collapse;font-size:13px;">
      <thead>
        <tr style="border-bottom:1px solid #D6DDD5;">
          <th style="text-align:left;padding:8px 6px;">Protected forest</th>
          <th style="text-align:right;padding:8px 6px;">Inside</th>
          <th style="text-align:right;padding:8px 6px;">Within 3 km</th>
          <th style="text-align:right;padding:8px 6px;">3-10 km</th>
          <th style="text-align:right;padding:8px 6px;">Over 10 km</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
    ${nearHtml}
    <div class="footer">
      Anonymized reserve-proximity summary | Map & GIS data: ${escapeHtml(GIS_ATTRIBUTION)}
    </div>
  `;

  return baseDocumentShell(language, `${BRAND.appName} Forest Dept and RDD Summary`, body);
}
