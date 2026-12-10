"use client";

import { useState } from "react";
import {
  Check,
  DownloadSimple,
  ImagesSquare,
  ListChecks,
  MapPin,
  ShieldWarning,
  Warning,
  WhatsappLogo,
} from "@phosphor-icons/react";
import { useToast } from "@/components/kit/ToastProvider";
import type { LanguageCode, PlotAuditResult } from "@/lib/api";
import { getMessages, interpolate } from "@/lib/i18n";
import { downloadLandReportGeoJson } from "@/lib/landReport";

interface AssistantResultCardProps {
  result: PlotAuditResult;
  language: LanguageCode;
  onViewOnMap?: () => void;
}

export function AssistantResultCard({
  result,
  language,
  onViewOnMap,
}: AssistantResultCardProps) {
  const { showToast } = useToast();
  const m = getMessages(language);
  const [failed2020, setFailed2020] = useState(false);
  const [failed2026, setFailed2026] = useState(false);

  const verdict = result.verdict.verdict;
  const toneClass =
    verdict === "GREEN" ? "pass" : verdict === "AMBER" ? "review" : "block";

  const areaVal = result.geometry.effective_area_ha;
  const areaText =
    areaVal !== null && Number.isFinite(areaVal) ? `${areaVal.toFixed(2)} ha` : "--";

  const locationText = [result.hdx?.gn_division, result.hdx?.district]
    .filter(Boolean)
    .join(", ");

  const reserveKm = result.wdpa?.nearest_reserve_km;
  const reserveName =
    result.wdpa?.nearest_reserve_name || m.result.protectedForestFallback;
  const reserveText = result.wdpa?.wdpa_overlap
    ? interpolate(m.result.insideReserveName, { name: reserveName })
    : reserveKm !== null && reserveKm !== undefined
      ? interpolate(m.result.kmToReserveName, {
          km: reserveKm.toFixed(1),
          name: reserveName,
        })
      : m.result.reserveDistance;

  const lossVal = result.satellite?.post_2020_loss_ha;
  const lossText =
    lossVal !== null && lossVal !== undefined
      ? interpolate(m.result.post2020LossStat, { loss: lossVal.toFixed(2) })
      : m.result.post2020LossChecked;

  const thumb2020 = result.satellite?.thumb_2020_url ?? null;
  const thumb2026 = result.satellite?.thumb_2026_url ?? null;
  const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(result.fix_card.whatsapp_text)}`;

  function handleDownload() {
    downloadLandReportGeoJson(result, { language });
    showToast(m.result.landReportDownloadedToast, "check-circle");
  }

  return (
    <div className={`chat-result-card ${toneClass}`} aria-label="Plot check result">
      <div className="crc-head">
        <span className="crc-icon" aria-hidden="true">
          {verdict === "GREEN" ? (
            <Check size={17} weight="bold" />
          ) : verdict === "AMBER" ? (
            <Warning size={17} weight="fill" />
          ) : (
            <ShieldWarning size={17} weight="fill" />
          )}
        </span>
        <div className="crc-title">
          <b>{result.verdict.ui_label}</b>
          {locationText ? <span className="small">{locationText}</span> : null}
        </div>
      </div>

      <div className="crc-stats">
        <span className="crc-stat num">{areaText}</span>
        <span className="crc-stat">{reserveText}</span>
        <span className="crc-stat num">{lossText}</span>
      </div>

      {thumb2020 || thumb2026 ? (
        <div className="crc-thumbs">
          <figure>
            {thumb2020 && !failed2020 ? (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={thumb2020}
                  alt="2020 satellite baseline"
                  referrerPolicy="no-referrer"
                  onError={() => setFailed2020(true)}
                />
              </>
            ) : (
              <div className="crc-thumb-fallback">
                <ImagesSquare size={18} weight="light" aria-hidden="true" />
              </div>
            )}
            <figcaption>{m.result.baseline2020}</figcaption>
          </figure>
          <figure>
            {thumb2026 && !failed2026 ? (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={thumb2026}
                  alt="Current satellite view"
                  referrerPolicy="no-referrer"
                  onError={() => setFailed2026(true)}
                />
              </>
            ) : (
              <div className="crc-thumb-fallback">
                <ImagesSquare size={18} weight="light" aria-hidden="true" />
              </div>
            )}
            <figcaption>{m.result.recent2026}</figcaption>
          </figure>
        </div>
      ) : null}

      {result.fix_card.steps.length > 0 ? (
        <ul className="crc-steps">
          {result.fix_card.steps.slice(0, 3).map((step, idx) => (
            <li key={idx}>{step}</li>
          ))}
        </ul>
      ) : null}

      {result.rc123_checklist ? (
        <div className="crc-rc123">
          <ListChecks size={15} weight="light" aria-hidden="true" />
          <span>{result.rc123_checklist.title}</span>
        </div>
      ) : null}

      <div className="crc-actions">
        <button type="button" className="btn btn-line btn-sm" onClick={handleDownload}>
          <DownloadSimple size={15} weight="light" aria-hidden="true" />
          <span>{m.result.downloadLandReport}</span>
        </button>
        <a
          href={whatsappUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="btn btn-line btn-sm"
        >
          <WhatsappLogo size={15} weight="light" aria-hidden="true" />
          <span>{m.result.shareWhatsapp}</span>
        </a>
        {onViewOnMap ? (
          <button type="button" className="btn btn-line btn-sm" onClick={onViewOnMap}>
            <MapPin size={15} weight="light" aria-hidden="true" />
            <span>{m.result.viewOnMap}</span>
          </button>
        ) : null}
      </div>
    </div>
  );
}

export default AssistantResultCard;
