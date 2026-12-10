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
export const AUDIT_REPORT_ATTRIBUTION =
  "EU JRC, Hansen/UMD, Sentinel-2 (Google Earth Engine), UNEP-WCMC WDPA, HDX ADM4, RRISL";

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
    return { bg: "#E2F3E9", border: "#9AD6B4", ink: "#11784C", badge: "PASS" };
  }
  if (verdict === "AMBER") {
    return { bg: "#FFF0D3", border: "#F0C56B", ink: "#A86400", badge: "REVIEW" };
  }
  return { bg: "#FCE5E2", border: "#F0A49D", ink: "#C1352A", badge: "BLOCK" };
}

function baseDocumentShell(language: LanguageCode, title: string, bodyHtml: string): string {
  return `<!DOCTYPE html>
<html lang="${escapeHtml(language)}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <style>
    @font-face{font-family:"Geist";src:url("/fonts/geist-latin-wght-normal.woff2") format("woff2");font-weight:100 900;font-display:swap}
    @font-face{font-family:"Noto Sans Sinhala";src:url("/fonts/noto-sans-sinhala-sinhala-400-normal.woff2") format("woff2");font-weight:400;font-display:swap}
    @font-face{font-family:"Noto Sans Sinhala";src:url("/fonts/noto-sans-sinhala-sinhala-700-normal.woff2") format("woff2");font-weight:700;font-display:swap}
    @font-face{font-family:"Noto Sans Tamil";src:url("/fonts/noto-sans-tamil-tamil-400-normal.woff2") format("woff2");font-weight:400;font-display:swap}
    @font-face{font-family:"Noto Sans Tamil";src:url("/fonts/noto-sans-tamil-tamil-700-normal.woff2") format("woff2");font-weight:700;font-display:swap}
    @page { size: A4; margin: 14mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 24px;
      background: #ECEFEA;
      color: #0E1B14;
      font-family: "Geist", "Noto Sans Sinhala", "Noto Sans Tamil", system-ui, -apple-system, sans-serif;
      font-size: 13.5px;
      line-height: 1.55;
    }
    .sheet {
      max-width: 860px;
      margin: 0 auto;
      background: #FFFFFF;
      border: 1px solid #E1E6DF;
      border-radius: 16px;
      overflow: hidden;
      box-shadow: 0 12px 32px -12px rgba(8, 28, 18, 0.16);
    }
    .header-band {
      background: #123524;
      color: #FFFFFF;
      padding: 18px 24px;
      border-bottom: 4px solid #C9F24B;
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
      flex-wrap: wrap;
    }
    .header-brand {
      font-size: 12px;
      font-weight: 600;
      letter-spacing: 0.02em;
      color: #C9F24B;
      text-transform: uppercase;
    }
    .header-band h1 {
      margin: 4px 0 0 0;
      font-size: 20px;
      line-height: 1.25;
      color: #FFFFFF;
      letter-spacing: -0.02em;
    }
    .header-sub {
      margin-top: 4px;
      font-size: 12.5px;
      color: rgba(255, 255, 255, 0.8);
    }
    .header-meta {
      text-align: right;
      font-size: 12px;
      color: rgba(255, 255, 255, 0.85);
    }
    .body-pad {
      padding: 20px 24px 24px;
    }
    .watermark {
      border: 1px solid #C9D3C8;
      background: #F3F5F1;
      color: #0E1B14;
      padding: 9px 12px;
      border-radius: 10px;
      font-size: 12px;
      font-weight: 600;
      margin-bottom: 14px;
    }
    h2 {
      margin: 18px 0 8px 0;
      font-size: 14.5px;
      font-weight: 650;
      color: #0E1B14;
    }
    .meta { font-size: 12px; color: #66746B; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
    .num { font-variant-numeric: tabular-nums; }
    .verdict {
      padding: 13px 15px;
      border-radius: 12px;
      border: 1px solid;
      margin-bottom: 14px;
    }
    .badge {
      display: inline-block;
      padding: 2px 9px;
      border-radius: 999px;
      color: #FFFFFF;
      font-size: 11px;
      font-weight: 700;
      margin-right: 8px;
      letter-spacing: 0.02em;
    }
    .pill-lime {
      display: inline-block;
      padding: 3px 10px;
      border-radius: 999px;
      background: #C9F24B;
      color: #0E1B14;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.03em;
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(185px, 1fr));
      gap: 10px;
      margin-bottom: 14px;
    }
    .card {
      border: 1px solid #E1E6DF;
      border-radius: 10px;
      padding: 10px 12px;
      background: #F9FAF8;
    }
    .card-label { font-size: 11px; color: #66746B; display: block; margin-bottom: 2px; }
    .card-val { font-size: 13.5px; font-weight: 600; color: #0E1B14; font-variant-numeric: tabular-nums; }
    ol { margin: 8px 0 0 0; padding-left: 20px; }
    li { margin-bottom: 6px; }
    .rc-item {
      border: 1px solid #E1E6DF;
      background: #F3F5F1;
      border-radius: 10px;
      padding: 9px 12px;
      margin-bottom: 8px;
    }
    table.rpt {
      width: 100%;
      border-collapse: collapse;
      font-size: 12px;
      margin-top: 6px;
    }
    table.rpt th {
      text-align: left;
      padding: 7px 6px;
      background: #F3F5F1;
      border-bottom: 1.5px solid #D3DBD1;
      color: #2C3A31;
      font-weight: 600;
      font-size: 11px;
    }
    table.rpt td {
      padding: 7px 6px;
      border-bottom: 1px solid #E1E6DF;
      vertical-align: top;
    }
    table.rpt td.n, table.rpt th.n { text-align: right; font-variant-numeric: tabular-nums; }
    .hash-box {
      margin-top: 10px;
      padding: 10px 12px;
      border-radius: 10px;
      background: rgba(255, 255, 255, 0.12);
      color: #FFFFFF;
    }
    .seal-title {
      font-size: 12px;
      font-weight: 700;
      color: #C9F24B;
      margin-bottom: 2px;
    }
    .seal-sub {
      font-size: 11px;
      opacity: 0.85;
      margin-bottom: 6px;
    }
    .seal-hash {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11px;
      word-break: break-all;
      opacity: 0.95;
    }
    .attest-box {
      margin-top: 16px;
      padding: 14px;
      border-radius: 12px;
      background: #F3F5F1;
      border: 1px solid #E1E6DF;
    }
    .footer {
      margin-top: 18px;
      padding-top: 12px;
      border-top: 1px solid #E1E6DF;
      font-size: 11px;
      color: #66746B;
    }
    @media print {
      * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      body { background: #FFFFFF; padding: 0; }
      .sheet { border: none; border-radius: 0; box-shadow: none; max-width: 100%; }
      .header-band { border-radius: 0; }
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
    <div class="header-band">
      <div>
        <div class="header-brand">${escapeHtml(BRAND.appName)} | ${escapeHtml(m.check.title)}</div>
        <h1>${escapeHtml(result.verdict.ui_label)}</h1>
      </div>
      <div class="header-meta">${escapeHtml(new Date().toISOString().slice(0, 16).replace("T", " "))} UTC</div>
    </div>
    <div class="body-pad">
      <div class="watermark">${escapeHtml(watermark)}</div>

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
    </div>
  `;

  return baseDocumentShell(context.language, `${BRAND.appName} Land Report`, body);
}

export function buildPrintableFixCardHtml(
  result: PlotAuditResult,
  context: LandReportContext,
): string {
  const m = getMessages(context.language);
  const vStyle = getVerdictBannerStyle(result.verdict.verdict);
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
    <div class="header-band">
      <div>
        <div class="header-brand">${escapeHtml(BRAND.appName)} | ${escapeHtml(humanRuleLabel)}</div>
        <h1>${escapeHtml(result.fix_card.headline)}</h1>
      </div>
      <div class="header-meta">
        <span class="badge" style="background:${vStyle.ink};margin-right:0;">${escapeHtml(vStyle.badge)}</span>
        <div style="margin-top:4px;">${escapeHtml(new Date().toISOString().slice(0, 10))}</div>
      </div>
    </div>
    <div class="body-pad">
      <div class="watermark">${escapeHtml(watermark)}</div>
      <p>${escapeHtml(result.fix_card.summary)}</p>
      <ol>${stepsHtml}</ol>
      ${rcHtml}
      <div class="footer">${escapeHtml(watermark)} | ${escapeHtml(GIS_ATTRIBUTION)}</div>
    </div>
  `;

  return baseDocumentShell(context.language, `${BRAND.appName} Fix Card`, body);
}

export function buildPrintableRc123ChecklistHtml(
  result: PlotAuditResult,
  context: LandReportContext,
): string {
  const m = getMessages(context.language);
  const rc = result.rc123_checklist;
  if (!rc) {
    return buildPrintableFixCardHtml(result, context);
  }

  const watermark = result.watermarked_notice || WATERMARK_EN;
  const humanRuleLabel = getRuleLabel(result.verdict.rule_id, context.language);
  const prefilledEntries = Object.entries(rc.prefilled_fields || {}).filter(
    ([, val]) => val !== null && val !== undefined && String(val).trim() !== "",
  );

  const prefilledHtml = prefilledEntries.length
    ? `<div class="grid">
         ${prefilledEntries
           .map(
             ([key, val]) => `<div class="card">
               <span class="card-label">${escapeHtml(key.replace(/_/g, " "))}</span>
               <span class="card-val">${escapeHtml(String(val))}</span>
             </div>`,
           )
           .join("")}
       </div>`
    : "";

  const itemsHtml = rc.checklist_items
    .map(
      (item) => `<tr>
        <td class="n" style="width:44px;"><b>${item.step_number}</b></td>
        <td style="width:28%;"><b>${escapeHtml(item.title)}</b></td>
        <td>${escapeHtml(item.detail)}</td>
        <td style="width:24%;">${escapeHtml(item.responsible_office)}</td>
      </tr>`,
    )
    .join("");

  const body = `
    <div class="header-band">
      <div>
        <div class="header-brand">${escapeHtml(BRAND.appName)} | Form ${escapeHtml(rc.form_code)}</div>
        <h1>${escapeHtml(rc.title)}</h1>
        <div class="header-sub">${escapeHtml(rc.subtitle)}</div>
      </div>
      <div class="header-meta">
        <div>${escapeHtml(humanRuleLabel)}</div>
        <div style="margin-top:4px;">${escapeHtml(new Date().toISOString().slice(0, 10))}</div>
      </div>
    </div>
    <div class="body-pad">
      <div class="watermark">${escapeHtml(watermark)}</div>
      ${prefilledHtml}
      <h2>Grama Niladhari &amp; Rubber Development Officer Checklist</h2>
      <table class="rpt">
        <thead>
          <tr>
            <th class="n">#</th>
            <th>Step</th>
            <th>What to prepare</th>
            <th>${escapeHtml(m.result.officeLabel)}</th>
          </tr>
        </thead>
        <tbody>${itemsHtml}</tbody>
      </table>
      <p class="meta" style="margin-top:14px;">${escapeHtml(rc.disclaimer)}</p>
      <div class="footer">${escapeHtml(watermark)} | ${escapeHtml(GIS_ATTRIBUTION)}</div>
    </div>
  `;

  return baseDocumentShell(context.language, `${BRAND.appName} Form RC123 Checklist`, body);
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
    <div class="header-band">
      <div>
        <div class="header-brand">${escapeHtml(BRAND.appName)} | Forest Watch Plot Report</div>
        <h1>${escapeHtml(plot.plotRef)}</h1>
        <div class="header-sub">${escapeHtml(groupName)}</div>
      </div>
      <div class="header-meta">${escapeHtml(new Date().toISOString().slice(0, 16).replace("T", " "))} UTC</div>
    </div>
    <div class="body-pad">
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
            `<tr><td>${escapeHtml(r.reserveName)}</td><td class="n">${r.inside}</td><td class="n">${r.within3Km}</td><td class="n">${r.from3To10Km}</td><td class="n">${r.over10Km}</td></tr>`,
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
    <div class="header-band">
      <div>
        <div class="header-brand">${escapeHtml(BRAND.appName)} | Forest Department and RDD summary</div>
        <h1>${escapeHtml(summary.batchName)}</h1>
        <div class="header-sub">${summary.totalPlots} plots | checked ${escapeHtml(summary.checkedLabel)}</div>
      </div>
      <div class="header-meta">${escapeHtml(new Date().toISOString().slice(0, 10))}</div>
    </div>
    <div class="body-pad">
      <div class="watermark" style="background:#E2F3E9;border-color:#9AD6B4;color:#11784C;">
        No farmer names, ID numbers or phone numbers in this summary.
      </div>
      <table class="rpt">
        <thead>
          <tr>
            <th>Protected forest</th>
            <th class="n">Inside</th>
            <th class="n">Within 3 km</th>
            <th class="n">3-10 km</th>
            <th class="n">Over 10 km</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
      ${nearHtml}
      <div class="footer">
        Anonymized reserve-proximity summary | Map & GIS data: ${escapeHtml(GIS_ATTRIBUTION)}
      </div>
    </div>
  `;

  return baseDocumentShell(language, `${BRAND.appName} Forest Dept and RDD Summary`, body);
}

export interface SignedBatchAuditReportInput {
  batchLabel: string;
  organisationName: string;
  status: string;
  signedAt: string | null;
  signedByName: string | null;
  dossierSha256: string | null;
  hsCode: string;
  naturalRubberPct: number;
  netMassKg: number;
  effectiveYieldKgHaYr: number | null;
  plots: WatchPlotRecord[];
  attestations?: readonly string[];
}

export const DEFAULT_OFFICER_ATTESTATIONS = [
  "I have seen each seller's ID card and the original land deed or permit for every farmer in this group.",
  "I have checked every replanting plot, and no natural forest was cleared after 31 December 2020.",
  "I take responsibility for this EU submission and will keep these records for 5 years.",
] as const;

export function buildPrintableSignedBatchAuditReportHtml(
  input: SignedBatchAuditReportInput,
  language: LanguageCode = "en",
): string {
  const activePlots = input.plots.filter((p) => !p.removedFromShipment);
  const totalHa = activePlots.reduce((sum, p) => sum + (p.areaHa || 0), 0);
  const forestFreeHa = activePlots.reduce((sum, p) => {
    const eff = p.replantingConfirmed && p.verdict === "AMBER" ? "GREEN" : p.verdict;
    return eff === "GREEN" ? sum + (p.areaHa || 0) : sum;
  }, 0);
  const insideProtectedHa = activePlots.reduce(
    (sum, p) => (p.wdpaOverlap ? sum + (p.areaHa || 0) : sum),
    0,
  );
  const replantingConfirmedCount = activePlots.filter((p) => p.replantingConfirmed).length;
  const forestFreePct =
    totalHa > 0 ? Math.min(100, (forestFreeHa / totalHa) * 100).toFixed(1) : "0.0";

  const dryRubberKg = (input.netMassKg * input.naturalRubberPct) / 100;
  const computedYield =
    input.effectiveYieldKgHaYr ?? (totalHa > 0 ? dryRubberKg / totalHa : 0);
  const parsedSignedAt = input.signedAt ? new Date(input.signedAt) : null;
  const safeSignedDate =
    parsedSignedAt && !Number.isNaN(parsedSignedAt.getTime()) ? parsedSignedAt : new Date();
  const signedDate = `${safeSignedDate.toISOString().slice(0, 16).replace("T", " ")} UTC`;

  const attestations =
    input.attestations && input.attestations.length > 0
      ? input.attestations
      : DEFAULT_OFFICER_ATTESTATIONS;

  const plotRowsHtml = activePlots.length
    ? activePlots
        .map((p) => {
          const eff = p.replantingConfirmed && p.verdict === "AMBER" ? "GREEN" : p.verdict;
          const vStyle = getVerdictBannerStyle(eff);
          const humanVerdict = p.replantingConfirmed
            ? "Replanting confirmed (Pass)"
            : getRuleLabel(p.verdictRuleId, language);
          const reserveDist = p.wdpaOverlap
            ? `Inside (${p.nearestReserveName})`
            : `${p.nearestReserveKm.toFixed(1)} km (${p.nearestReserveName})`;
          const baselineLabel = p.baseline2020Forest ? "Forest" : "Non-forest";
          const tierOrPermit = p.permitCode || `Tier ${p.permitType || "verified"}`;

          return `<tr>
            <td><b>${escapeHtml(p.plotRef)}</b><br /><span class="meta">${escapeHtml(p.farmerName)}</span></td>
            <td>${escapeHtml(p.gnDivision)}, ${escapeHtml(p.district)}</td>
            <td class="n">${p.areaHa.toFixed(2)} ha<br /><span class="meta">${escapeHtml(p.arpDisplay)}</span></td>
            <td>${escapeHtml(tierOrPermit)}</td>
            <td>${escapeHtml(reserveDist)}</td>
            <td class="n">${escapeHtml(baselineLabel)}<br /><span class="meta">${p.post2020LossHa.toFixed(2)} ha loss</span></td>
            <td><span class="badge" style="background:${vStyle.ink};margin-right:0;">${escapeHtml(vStyle.badge)}</span><div style="margin-top:3px;">${escapeHtml(humanVerdict)}</div></td>
          </tr>`;
        })
        .join("")
    : `<tr><td colspan="7">No active plots in this group.</td></tr>`;

  const m = getMessages(language);
  const statusBadge =
    input.status === "APPROVED" ? "APPROVED &amp; LOCKED" : escapeHtml(input.status);
  const hashDisplay =
    input.dossierSha256 || m.watch.verificationSealPending;

  const body = `
    <div class="header-band">
      <div style="flex:1;min-width:260px;">
        <div class="header-brand">${escapeHtml(BRAND.appName)} | EUDR Forest-Free Compliance Audit Summary</div>
        <h1>${escapeHtml(input.batchLabel)}</h1>
        <div class="header-sub">Organisation: ${escapeHtml(input.organisationName)}</div>
        <div class="hash-box">
          <div class="seal-title">${escapeHtml(m.watch.verificationSealLabel)}</div>
          <div class="seal-sub">${escapeHtml(m.watch.verificationSealSubtitle)}</div>
          <div class="seal-hash">${escapeHtml(hashDisplay)}</div>
        </div>
      </div>
      <div class="header-meta">
        <span class="pill-lime">${statusBadge}</span>
        <div style="margin-top:8px;">Signed off: ${escapeHtml(signedDate)}</div>
        <div>Officer: ${escapeHtml(input.signedByName || "Compliance officer")}</div>
      </div>
    </div>

    <div class="body-pad">
      <h2>Executive KPI Summary</h2>
      <div class="grid">
        <div class="card">
          <span class="card-label">Active plots verified</span>
          <span class="card-val">${activePlots.length} (${totalHa.toFixed(2)} ha)</span>
        </div>
        <div class="card">
          <span class="card-label">Forest-free verified</span>
          <span class="card-val">${forestFreePct}% (${forestFreeHa.toFixed(2)} ha)</span>
        </div>
        <div class="card">
          <span class="card-label">Inside protected forest</span>
          <span class="card-val">${insideProtectedHa.toFixed(2)} ha</span>
        </div>
        <div class="card">
          <span class="card-label">Replanting confirmed</span>
          <span class="card-val">${replantingConfirmedCount} ${replantingConfirmedCount === 1 ? "plot" : "plots"}</span>
        </div>
        <div class="card">
          <span class="card-label">Customs &amp; NR content</span>
          <span class="card-val">HS ${escapeHtml(input.hsCode)} | ${Math.round(input.naturalRubberPct)}% NR | ${Math.round(input.netMassKg).toLocaleString("en-US")} kg</span>
        </div>
        <div class="card">
          <span class="card-label">RRISL yield check</span>
          <span class="card-val">${Math.round(computedYield).toLocaleString("en-US")} kg/ha/yr</span>
        </div>
      </div>

      <h2>Plot-by-Plot Verification Table</h2>
      <table class="rpt">
        <thead>
          <tr>
            <th>Plot Ref</th>
            <th>Village / District</th>
            <th class="n">Area (ha / A-R-P)</th>
            <th>Permit / Legality</th>
            <th>Nearest Forest</th>
            <th class="n">2020 / Loss</th>
            <th>Verdict</th>
          </tr>
        </thead>
        <tbody>${plotRowsHtml}</tbody>
      </table>

      <div class="attest-box">
        <h2 style="margin-top:0;">Human Sign-Off &amp; Legal Attestation</h2>
        <ol style="margin-bottom:10px;">
          ${attestations.map((line) => `<li>${escapeHtml(line)}</li>`).join("")}
        </ol>
        <div class="meta" style="color:#0E1B14;">
          <strong>Compliance Officer:</strong> ${escapeHtml(input.signedByName || "Compliance officer")} |
          <strong>Timestamp:</strong> ${escapeHtml(signedDate)}
        </div>
        <div class="meta" style="margin-top:4px;">
          EUDR Article 4/9 record retention: maintain this tamper-evident dossier and supporting deeds/permits for 5 years.
        </div>
      </div>

      <div class="footer">
        Scientific &amp; GIS sources: ${escapeHtml(AUDIT_REPORT_ATTRIBUTION)} | ${escapeHtml(GIS_ATTRIBUTION)}
      </div>
    </div>
  `;

  return baseDocumentShell(
    language,
    `${BRAND.appName} EUDR Compliance Audit Report - ${input.batchLabel}`,
    body,
  );
}
