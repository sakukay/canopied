"use client";

import { useState } from "react";
import {
  CaretRight,
  Check,
  CheckCircle,
  Circle,
  Copy,
  DownloadSimple,
  Flag,
  GlobeHemisphereWest,
  LockSimple,
  MapPinArea,
  Plus,
  Printer,
  SealCheck,
  Signature,
  User,
  WarningCircle,
  XCircle,
} from "@phosphor-icons/react";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import { BRAND } from "@/config/brand";
import { interpolate } from "@/lib/i18n";
import type { WatchBatchView } from "@/lib/batchUpload";
import { BOM_PRESETS, type WatchPlotRecord } from "@/lib/sampleWatchData";

interface ExportSignOffViewProps {
  batch: WatchBatchView;
  isLocked: boolean;
  duplicating: boolean;
  signing: boolean;
  exportBusy: boolean;
  signOffError: string | null;
  onOpenPlot: (plot: WatchPlotRecord) => void;
  onSignOff: (payload: {
    officerName: string;
    hsCode?: string;
    naturalRubberPct?: number;
    narUnits?: number | null;
  }) => Promise<void>;
  onDuplicateAsDraft: () => void;
  onStartNewGroup: () => void;
  onDownloadTraces: () => Promise<void>;
  onDownloadDossier: () => Promise<void>;
  onPrintAuditReport: () => void;
}

function effectiveVerdict(plot: WatchPlotRecord) {
  if (plot.replantingConfirmed && plot.verdict === "AMBER") return "GREEN" as const;
  return plot.verdict;
}

export default function ExportSignOffView({
  batch,
  isLocked,
  duplicating,
  signing,
  exportBusy,
  signOffError,
  onOpenPlot,
  onSignOff,
  onDuplicateAsDraft,
  onStartNewGroup,
  onDownloadTraces,
  onDownloadDossier,
  onPrintAuditReport,
}: ExportSignOffViewProps) {
  const { messages } = useLanguage();
  const wm = messages.watch;
  const activePlots = batch.plots.filter((p) => !p.removedFromShipment);
  const flaggedPlots = activePlots.filter((p) => effectiveVerdict(p) !== "GREEN");
  const readyCount = activePlots.length - flaggedPlots.length;

  const [attestId, setAttestId] = useState(false);
  const [attestPermit, setAttestPermit] = useState(false);
  const [attestEudr, setAttestEudr] = useState(false);
  const [officerName, setOfficerName] = useState("");
  const [hsCode, setHsCode] = useState(batch.hsCode || "4001");
  const [nrPct, setNrPct] = useState(String(batch.naturalRubberPct || 100));
  const [narUnits, setNarUnits] = useState(
    batch.narUnits !== null && batch.narUnits !== undefined ? String(batch.narUnits) : "",
  );

  const selectedPreset =
    BOM_PRESETS.find((b) => b.hsCode === hsCode) ?? BOM_PRESETS[0];
  const narMissing =
    selectedPreset.requiresNar &&
    !(Number.parseInt(narUnits, 10) > 0 || (batch.narUnits ?? 0) > 0);
  const volumeBlocked = Boolean(batch.volumeCheck?.export_blocked);

  const allPlotsReady = activePlots.length > 0 && flaggedPlots.length === 0;
  const allTicks = attestId && attestPermit && attestEudr;
  const nameReady = officerName.trim().length >= 2;
  const canSign =
    !isLocked &&
    allPlotsReady &&
    allTicks &&
    nameReady &&
    !narMissing &&
    !volumeBlocked;

  const lockMessage =
    flaggedPlots.length > 0
      ? `Fix ${flaggedPlots.length} ${flaggedPlots.length === 1 ? "plot" : "plots"} above to unlock sign-off.`
      : activePlots.length === 0
        ? "Add plots to this group to unlock sign-off."
        : volumeBlocked
          ? batch.volumeCheck?.message || "Volume check blocked sign-off."
          : narMissing
            ? "Add Item count (NAR) under EU customs details below."
            : "";

  const signWhy = !activePlots.length
    ? "Add plots to this group first."
    : flaggedPlots.length > 0
      ? `Fix ${flaggedPlots.length} ${flaggedPlots.length === 1 ? "plot" : "plots"} first.`
      : volumeBlocked
        ? "Resolve volume check limit first."
        : narMissing
          ? "Add item count (NAR) for tyres/tubes."
          : !allTicks
            ? "Tick all three statements."
            : !nameReady
              ? "Add your full name."
              : "Ready to sign.";

  return (
    <section
      className="view panel on"
      id="v-export"
      aria-label="Export for EU (TRACES)"
    >
      <div className="vhead">
        <div className="flex-1">
          <h2>{wm.exportTitle}</h2>
          <p>{interpolate(wm.exportSubtitle, { assistant: BRAND.assistantName })}</p>
        </div>
      </div>

      <div className="lockbar">
        <div className="lockbar-copy">
          <LockSimple size={18} weight="fill" className="lockbar-icon" aria-hidden="true" />
          <div>
            <div>
              {isLocked
                ? interpolate(wm.approvedLockedBanner, {
                    officer: batch.signedByName || "Compliance officer",
                  })
                : wm.approvedLockedChip}
            </div>
            <div className="lockbar-sub">{wm.approvedLockedExplain}</div>
          </div>
        </div>
        <div className="lockbar-actions">
          <button
            type="button"
            className="btn btn-lime btn-sm"
            disabled={duplicating}
            onClick={onDuplicateAsDraft}
          >
            <Copy size={15} weight="light" aria-hidden="true" />
            <span>{duplicating ? wm.duplicatingDraftBtn : wm.duplicateAsDraftBtn}</span>
          </button>
          <button
            type="button"
            className="btn btn-line btn-sm bg-white text-[var(--ink)]"
            onClick={onStartNewGroup}
          >
            <Plus size={15} weight="light" aria-hidden="true" />
            <span>{wm.startNewGroupBtn}</span>
          </button>
        </div>
      </div>

      <div className="vbody">
        <div className="two">
          <div>
            {!isLocked && flaggedPlots.length > 0 ? (
              <div className="sect mt-0">
                <h3>
                  <Flag size={18} weight="light" aria-hidden="true" />
                  <span>Fix these first</span>
                </h3>
                <div>
                  {flaggedPlots.map((plot) => {
                    const eff = effectiveVerdict(plot);
                    const isBlock = eff === "RED";
                    return (
                      <div
                        key={plot.id}
                        className="flag"
                        style={{
                          background: isBlock
                            ? "var(--block-bg)"
                            : "var(--review-bg)",
                        }}
                      >
                        {isBlock ? (
                          <XCircle
                            size={22}
                            weight="fill"
                            className="shrink-0 text-[var(--block)]"
                            aria-hidden="true"
                          />
                        ) : (
                          <WarningCircle
                            size={22}
                            weight="fill"
                            className="shrink-0 text-[var(--review)]"
                            aria-hidden="true"
                          />
                        )}
                        <div className="grow">
                          <b>{plot.plotRef}</b>
                          <small>{plot.uiLabel}</small>
                        </div>
                        <button
                          type="button"
                          className="btn btn-line btn-sm bg-white"
                          onClick={() => onOpenPlot(plot)}
                        >
                          Open plot
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {!isLocked && batch.integrityIssues.length > 0 ? (
              <div className="sect">
                <h3>
                  <WarningCircle size={18} weight="light" aria-hidden="true" />
                  <span>Group checks</span>
                </h3>
                {batch.integrityIssues.map((issue, idx) => (
                  <div key={idx} className="flag">
                    <div className="grow">
                      <b>{issue.code.replace(/_/g, " ")}</b>
                      <small>{issue.message}</small>
                    </div>
                  </div>
                ))}
              </div>
            ) : null}

            {!isLocked ? (
              <div
                className={`zone ${
                  flaggedPlots.length > 0 || activePlots.length === 0 || volumeBlocked
                    ? "locked"
                    : ""
                }`}
              >
                {lockMessage ? (
                  <div className="lockmsg on">
                    <LockSimple size={16} weight="fill" aria-hidden="true" />
                    <span>{lockMessage}</span>
                  </div>
                ) : null}

                <div className="sect">
                  <details className="cust" open={selectedPreset.requiresNar}>
                    <summary>
                      <CaretRight size={16} weight="light" aria-hidden="true" />
                      <span>
                        EU customs details{" "}
                        <span className="small font-normal">(optional)</span>
                      </span>
                    </summary>
                    <div className="grid2 pb-1.5">
                      <div className="field">
                        <span className="label">Product code</span>
                        <label className="input">
                          <select
                            value={hsCode}
                            onChange={(e) => setHsCode(e.target.value)}
                          >
                            <option value="4001">HS 4001 | Dry natural rubber</option>
                            <option value="4011">HS 4011 | Tyres</option>
                            <option value="4013">HS 4013 | Inner tubes</option>
                            <option value="4015">HS 4015 | Gloves</option>
                          </select>
                        </label>
                      </div>
                      <div className="field">
                        <span className="label">Natural rubber content</span>
                        <label className="input">
                          <input
                            inputMode="decimal"
                            value={nrPct}
                            onChange={(e) => setNrPct(e.target.value)}
                          />
                          <span className="adorn">%</span>
                        </label>
                      </div>
                      <div className="field">
                        <span className="label">Item count</span>
                        <label className="input">
                          <input
                            inputMode="numeric"
                            value={narUnits}
                            onChange={(e) => setNarUnits(e.target.value)}
                            placeholder="Only for tyres and tubes"
                          />
                        </label>
                        <span className="hint">
                          Needed for HS 4011 and 4013.
                        </span>
                      </div>
                    </div>
                  </details>
                </div>

                <div className="sect">
                  <h3>
                    <Signature size={18} weight="light" aria-hidden="true" />
                    <span>Officer statements</span>
                  </h3>
                  <div className="grid gap-2">
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={attestId}
                        onChange={(e) => setAttestId(e.target.checked)}
                      />
                      <span>
                        I have seen each seller&apos;s ID card and the original land deed or permit for every farmer in this group.
                      </span>
                    </label>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={attestPermit}
                        onChange={(e) => setAttestPermit(e.target.checked)}
                      />
                      <span>
                        I have checked every replanting plot, and no natural forest was cleared after 31 December 2020.
                      </span>
                    </label>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={attestEudr}
                        onChange={(e) => setAttestEudr(e.target.checked)}
                      />
                      <span>
                        I take responsibility for this EU submission and will keep these records for 5 years.
                      </span>
                    </label>
                  </div>

                  <div className="field mt-3">
                    <span className="label">Your full name</span>
                    <label className="input">
                      <User size={18} weight="light" className="adorn" aria-hidden="true" />
                      <input
                        value={officerName}
                        onChange={(e) => setOfficerName(e.target.value)}
                        placeholder="Compliance officer's full name"
                      />
                    </label>
                  </div>
                </div>

                {signOffError ? (
                  <p role="alert" className="mt-3 text-xs font-medium text-[var(--block)]">
                    {signOffError}
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>

          <aside className="sticky grid gap-3">
            {!isLocked ? (
              <div className="signcard">
                <b className="text-[15px] font-semibold">Sign-off summary</b>
                <div className="rows">
                  <div className="r">
                    <MapPinArea size={18} weight="light" aria-hidden="true" />
                    <span>Plots in this group</span>
                    <b>{activePlots.length}</b>
                  </div>
                  <div className="r">
                    <CheckCircle
                      size={18}
                      weight="fill"
                      className="text-[var(--pass)]"
                      aria-hidden="true"
                    />
                    <span>Ready</span>
                    <b>{readyCount}</b>
                  </div>
                  <div className="r">
                    <Flag
                      size={18}
                      weight="light"
                      className="text-[var(--block)]"
                      aria-hidden="true"
                    />
                    <span>Need action first</span>
                    <b>{flaggedPlots.length}</b>
                  </div>
                </div>

                <ul className="chk">
                  <li className={allPlotsReady ? "ok" : ""}>
                    {allPlotsReady ? (
                      <CheckCircle
                        size={18}
                        weight="fill"
                        className="text-[var(--pass)]"
                        aria-hidden="true"
                      />
                    ) : (
                      <Circle size={18} weight="light" aria-hidden="true" />
                    )}
                    <span>Every plot is ready</span>
                  </li>
                  <li className={allTicks ? "ok" : ""}>
                    {allTicks ? (
                      <CheckCircle
                        size={18}
                        weight="fill"
                        className="text-[var(--pass)]"
                        aria-hidden="true"
                      />
                    ) : (
                      <Circle size={18} weight="light" aria-hidden="true" />
                    )}
                    <span>All 3 statements ticked</span>
                  </li>
                  <li className={nameReady ? "ok" : ""}>
                    {nameReady ? (
                      <CheckCircle
                        size={18}
                        weight="fill"
                        className="text-[var(--pass)]"
                        aria-hidden="true"
                      />
                    ) : (
                      <Circle size={18} weight="light" aria-hidden="true" />
                    )}
                    <span>Officer&apos;s name added</span>
                  </li>
                </ul>

                <button
                  type="button"
                  className="btn btn-lime btn-split btn-lg w-full justify-between"
                  disabled={!canSign || signing}
                  onClick={() => {
                    const parsedNar = Number.parseInt(narUnits, 10);
                    const parsedPct = Number.parseFloat(nrPct);
                    void onSignOff({
                      officerName: officerName.trim(),
                      hsCode,
                      naturalRubberPct: Number.isFinite(parsedPct) ? parsedPct : undefined,
                      narUnits: Number.isFinite(parsedNar) ? parsedNar : null,
                    });
                  }}
                >
                  <span>
                    {signing ? "Creating your EU file..." : "Sign off and create EU file"}
                  </span>
                  <span className="bi">
                    <Signature size={17} weight="regular" aria-hidden="true" />
                  </span>
                </button>
                <span className="small">{signWhy}</span>
                <p className="small m-0">
                  Signing approves and locks this group. It can&apos;t be changed afterwards.
                </p>
              </div>
            ) : null}

            <div className={`done ${isLocked ? "on" : ""}`}>
              <div className="flex items-center gap-3">
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[var(--lime)] text-[var(--ink)]">
                  <Check size={24} weight="regular" aria-hidden="true" />
                </span>
                <div>
                  <b className="text-[17px] font-semibold">
                    Signed off. Your EU file is ready.
                  </b>
                  <div className="text-[13px] opacity-75">
                    {batch.signedByName
                      ? `Approved by ${batch.signedByName}`
                      : "Approved and locked"}
                  </div>
                </div>
              </div>

              <div className="seal-box">
                <div className="seal-head">
                  <SealCheck size={16} weight="fill" className="text-[var(--lime)] shrink-0" aria-hidden="true" />
                  <span>{wm.verificationSealLabel}</span>
                </div>
                <p className="seal-sub">{wm.verificationSealSubtitle}</p>
                <code className="seal-hash">
                  {batch.dossierSha256 || wm.verificationSealPending}
                </code>
              </div>

              <div className="dl">
                <GlobeHemisphereWest
                  size={26}
                  weight="light"
                  className="shrink-0 text-[var(--lime)]"
                  aria-hidden="true"
                />
                <div className="grow">
                  <b>EU TRACES file</b>
                  <small>.geojson, ready to upload to TRACES</small>
                </div>
                <button
                  type="button"
                  className="btn btn-lime btn-sm"
                  disabled={exportBusy}
                  onClick={() => void onDownloadTraces()}
                >
                  <DownloadSimple size={15} weight="light" aria-hidden="true" />
                  <span>Download</span>
                </button>
              </div>

              <div className="dl">
                <SealCheck
                  size={26}
                  weight="light"
                  className="shrink-0 text-[var(--lime)]"
                  aria-hidden="true"
                />
                <div className="grow">
                  <b>Audit dossier</b>
                  <small>Tamper-evident record of the check and sign-off</small>
                </div>
                <button
                  type="button"
                  className="btn btn-lime btn-sm"
                  disabled={exportBusy}
                  onClick={() => void onDownloadDossier()}
                >
                  <DownloadSimple size={15} weight="light" aria-hidden="true" />
                  <span>Download</span>
                </button>
              </div>

              <div className="dl">
                <Printer
                  size={26}
                  weight="light"
                  className="shrink-0 text-[var(--lime)]"
                  aria-hidden="true"
                />
                <div className="grow">
                  <b>{wm.auditReportTitle}</b>
                  <small>{wm.auditReportSubtitle}</small>
                </div>
                <button
                  type="button"
                  className="btn btn-lime btn-sm"
                  onClick={onPrintAuditReport}
                >
                  <Printer size={15} weight="light" aria-hidden="true" />
                  <span>{wm.printAuditReport}</span>
                </button>
              </div>
            </div>
          </aside>
        </div>
      </div>
    </section>
  );
}
