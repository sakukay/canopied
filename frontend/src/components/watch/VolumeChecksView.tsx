"use client";

import { useEffect, useState } from "react";
import {
  CheckCircle,
  Copy,
  LockSimple,
  Notebook,
  Package,
  Trash,
  Warning,
  WarningCircle,
  XCircle,
} from "@phosphor-icons/react";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import { CountUpNumber } from "@/components/kit/CountUpNumber";
import type { AnnualLedgerEntry } from "@/lib/api";
import type { WatchBatchView } from "@/lib/batchUpload";
import { interpolate } from "@/lib/i18n";
import { BOM_PRESETS } from "@/lib/sampleWatchData";

interface VolumeChecksViewProps {
  batch: WatchBatchView;
  isLocked: boolean;
  duplicating: boolean;
  ledgerYear: number;
  ledgerEntries: AnnualLedgerEntry[];
  savingCustoms: boolean;
  onSaveCustoms: (next: {
    hsCode?: string;
    naturalRubberPct?: number;
    netMassKg?: number;
    harvestDays?: number;
    narUnits?: number | null;
  }) => Promise<void>;
  onDuplicateAsDraft: () => void;
  onRequestResetWorkspace: () => void;
}

export default function VolumeChecksView({
  batch,
  isLocked,
  duplicating,
  ledgerYear,
  ledgerEntries,
  savingCustoms,
  onSaveCustoms,
  onDuplicateAsDraft,
  onRequestResetWorkspace,
}: VolumeChecksViewProps) {
  const { messages } = useLanguage();
  const wm = messages.watch;
  const activePlots = batch.plots.filter((p) => !p.removedFromShipment);
  const totalHa = activePlots.reduce((sum, p) => sum + p.areaHa, 0);

  const [selectedPresetId, setSelectedPresetId] = useState<string>(() => {
    const match =
      BOM_PRESETS.find(
        (b) => b.hsCode === batch.hsCode && b.defaultPct === batch.naturalRubberPct,
      ) ?? BOM_PRESETS.find((b) => b.hsCode === batch.hsCode);
    return match?.id ?? BOM_PRESETS[0].id;
  });
  const [nrInput, setNrInput] = useState(String(batch.naturalRubberPct));
  const [massInput, setMassInput] = useState(String(batch.netMassKg));
  const [narInput, setNarInput] = useState(
    batch.narUnits !== null && batch.narUnits !== undefined ? String(batch.narUnits) : "",
  );
  const [resetArmed, setResetArmed] = useState(false);

  useEffect(() => {
    const match =
      BOM_PRESETS.find(
        (b) => b.hsCode === batch.hsCode && b.defaultPct === batch.naturalRubberPct,
      ) ?? BOM_PRESETS.find((b) => b.hsCode === batch.hsCode);
    if (match) setSelectedPresetId(match.id);
    setNrInput(String(batch.naturalRubberPct));
    setMassInput(String(batch.netMassKg));
    setNarInput(
      batch.narUnits !== null && batch.narUnits !== undefined ? String(batch.narUnits) : "",
    );
  }, [batch.id, batch.hsCode, batch.naturalRubberPct, batch.netMassKg, batch.narUnits]);

  const activePreset =
    BOM_PRESETS.find((b) => b.id === selectedPresetId) ?? BOM_PRESETS[0];

  const nrPct = Math.min(100, Math.max(0, Number.parseFloat(nrInput) || 0));
  const massKg = Math.max(0, Number.parseFloat(massInput) || 0);
  const dryKg = (massKg * nrPct) / 100;
  const liveYield =
    totalHa > 0
      ? dryKg / totalHa
      : batch.volumeCheck?.effective_yield_kg_ha_yr ?? 0;
  const effectiveYield =
    batch.volumeCheck &&
    Math.abs(batch.netMassKg - massKg) < 0.5 &&
    Math.abs(batch.naturalRubberPct - nrPct) < 0.5
      ? Math.max(liveYield, batch.volumeCheck.effective_yield_kg_ha_yr)
      : liveYield;

  const zone =
    effectiveYield <= 1500 ? "pass" : effectiveYield <= 2500 ? "review" : "block";
  const markerLeftPct = Math.min(98, Math.max(1, (effectiveYield / 2500) * 100));

  async function commitCustoms(overrides?: {
    hsCode?: string;
    naturalRubberPct?: number;
    netMassKg?: number;
    narUnits?: number | null;
  }) {
    if (isLocked) return;
    const nextMass = overrides?.netMassKg ?? (Number.parseFloat(massInput) || batch.netMassKg || 1000);
    const nextPct =
      overrides?.naturalRubberPct ??
      Math.min(100, Math.max(1, Number.parseFloat(nrInput) || batch.naturalRubberPct || 100));
    const parsedNar = Number.parseInt(narInput, 10);
    const nextNar =
      overrides?.narUnits !== undefined
        ? overrides.narUnits
        : Number.isFinite(parsedNar) && parsedNar >= 0
          ? parsedNar
          : null;

    await onSaveCustoms({
      hsCode: overrides?.hsCode ?? activePreset.hsCode,
      naturalRubberPct: nextPct,
      netMassKg: Math.max(1, nextMass),
      narUnits: nextNar,
    });
  }

  return (
    <section className="view panel on" id="v-volume" aria-label="Volume checks">
      <div className="vhead">
        <div className="flex-1">
          <h2>{wm.volumeTitle}</h2>
          <p>{wm.volumeSubtitle}</p>
        </div>
        {savingCustoms ? (
          <span className="chip">Saving...</span>
        ) : null}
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
        </div>
      </div>

      <div className="vbody">
        <div className="two">
          <div>
            <div className="grid2">
              <div className="field col-span-full">
                <span className="label">Product</span>
                <label className="input">
                  <Package size={18} weight="light" className="adorn" aria-hidden="true" />
                  <select
                    value={selectedPresetId}
                    disabled={isLocked}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setSelectedPresetId(nextId);
                      const preset = BOM_PRESETS.find((b) => b.id === nextId);
                      if (preset) {
                        setNrInput(String(preset.defaultPct));
                        void commitCustoms({
                          hsCode: preset.hsCode,
                          naturalRubberPct: preset.defaultPct,
                        });
                      }
                    }}
                  >
                    {BOM_PRESETS.map((preset) => (
                      <option key={preset.id} value={preset.id}>
                        {preset.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="field">
                <span className="label">Natural rubber content</span>
                <label className="input">
                  <input
                    inputMode="decimal"
                    disabled={isLocked}
                    value={nrInput}
                    onChange={(e) => setNrInput(e.target.value)}
                    onBlur={() => void commitCustoms()}
                  />
                  <span className="adorn">%</span>
                </label>
                <span className="hint">How much of the product is natural rubber.</span>
              </div>

              <div className="field">
                <span className="label">Shipment weight</span>
                <label className="input">
                  <input
                    inputMode="decimal"
                    disabled={isLocked}
                    value={massInput}
                    onChange={(e) => setMassInput(e.target.value)}
                    onBlur={() => void commitCustoms()}
                  />
                  <span className="adorn">kg</span>
                </label>
                <span className="hint">Net weight of this shipment.</span>
              </div>

              {activePreset.requiresNar ? (
                <div className="field col-span-full">
                  <span className="label">Item count (NAR)</span>
                  <label className="input">
                    <input
                      inputMode="numeric"
                      disabled={isLocked}
                      value={narInput}
                      onChange={(e) => setNarInput(e.target.value)}
                      onBlur={() => void commitCustoms()}
                      placeholder="Required for HS 4011 and HS 4013"
                    />
                  </label>
                  <span className="hint">
                    Needed for tyres and inner tubes before EU sign-off.
                  </span>
                </div>
              ) : null}
            </div>

            <div className="formula">
              <span>How it&apos;s worked out</span>
              <code>
                {Math.round(massKg).toLocaleString("en-US")} kg x {Math.round(nrPct)}% /{" "}
                {totalHa.toFixed(2)} ha = {Math.round(effectiveYield).toLocaleString("en-US")} kg per ha
              </code>
              <span className="small">
                Shipment weight x natural rubber content / land in this group.
              </span>
              {batch.volumeCheck?.cumulative_reuse_blocked ? (
                <span className="text-xs font-medium text-[var(--block)]">
                  {batch.volumeCheck.message}
                </span>
              ) : null}
            </div>
          </div>

          <div className="gauge">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="small text-white/70">
                  Rubber per hectare this year
                </div>
                <div className="big">
                  <CountUpNumber value={Math.round(effectiveYield)} decimals={0} />
                  <small>kg / ha</small>
                </div>
              </div>
              <span
                className="chip"
                style={
                  zone === "pass"
                    ? { background: "var(--lime)", color: "var(--ink)" }
                    : zone === "review"
                      ? { background: "#FFC85A", color: "var(--ink)" }
                      : { background: "#FF6B5E", color: "#FFFFFF" }
                }
              >
                {zone === "pass" ? (
                  <CheckCircle size={15} weight="fill" aria-hidden="true" />
                ) : zone === "review" ? (
                  <WarningCircle size={15} weight="fill" aria-hidden="true" />
                ) : (
                  <XCircle size={15} weight="fill" aria-hidden="true" />
                )}
                <span>
                  {zone === "pass"
                    ? "Within the normal limit"
                    : zone === "review"
                      ? "Above normal, check high-yield trees"
                      : "More than this land can grow"}
                </span>
              </span>
            </div>

            <div className="zones">
              <div className="z1" />
              <div className="z2" />
              <span className="mark" style={{ left: `${markerLeftPct}%` }} />
            </div>
            <div className="zl">
              <span>0</span>
              <span>1,500 normal limit</span>
              <span>2,500 top limit</span>
            </div>
            <div className="flex flex-wrap gap-4 text-[13px] opacity-85">
              <span>
                Dry rubber: <b>{Math.round(dryKg).toLocaleString("en-US")} kg</b>
              </span>
              <span>
                Land in this group: <b>{totalHa.toFixed(2)} ha</b>
              </span>
            </div>
          </div>

          <div className="sect full">
            <h3>
              <Notebook size={18} weight="light" aria-hidden="true" />
              <span>{interpolate(wm.ledgerHeading, { year: ledgerYear })}</span>
            </h3>
            <p className="small -mt-1 mb-2.5">
              {wm.ledgerSubtitle}
            </p>
            <div className="overflow-x-auto">
              <table className="ledger">
                <thead>
                  <tr>
                    <th>Plot</th>
                    <th>Status</th>
                    <th className="n">Land</th>
                    <th className="n">Supplied</th>
                    <th>Of yearly limit</th>
                  </tr>
                </thead>
                <tbody>
                  {ledgerEntries.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="small py-4">
                        {interpolate(wm.ledgerEmpty, { year: ledgerYear })}
                      </td>
                    </tr>
                  ) : (
                    ledgerEntries.map((entry) => {
                      const ceilingKg = Math.max(1, entry.area_ha * 2500);
                      const pct = Math.min(
                        100,
                        Math.round((entry.total_approved_dry_kg / ceilingKg) * 100),
                      );
                      return (
                        <tr key={`${entry.year}-${entry.plot_key}`}>
                          <td>
                            <b>{entry.plot_key}</b>
                          </td>
                          <td className="small">
                            {entry.status_label || `${entry.cumulative_yield_kg_ha_yr ?? 0} kg/ha/yr`}
                          </td>
                          <td className="n">{entry.area_ha.toFixed(2)} ha</td>
                          <td className="n">
                            {Math.round(entry.total_approved_dry_kg).toLocaleString("en-US")} kg
                          </td>
                          <td>
                            <div className="flex items-center gap-2">
                              <div className="bar">
                                <i style={{ width: `${pct}%` }} />
                              </div>
                              <span className="small num">{pct}%</span>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {!isLocked ? (
              <button
                type="button"
                className="btn btn-ghost btn-sm mt-2.5 text-[var(--block)]"
                onClick={() => {
                  if (!resetArmed) {
                    setResetArmed(true);
                    window.setTimeout(() => setResetArmed(false), 3000);
                    return;
                  }
                  setResetArmed(false);
                  onRequestResetWorkspace();
                }}
              >
                {resetArmed ? (
                  <>
                    <Warning size={16} weight="light" aria-hidden="true" />
                    <span>Are you sure? Click again to reset drafts</span>
                  </>
                ) : (
                  <>
                    <Trash size={16} weight="light" aria-hidden="true" />
                    <span>Clear draft and sample records</span>
                  </>
                )}
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </section>
  );
}
