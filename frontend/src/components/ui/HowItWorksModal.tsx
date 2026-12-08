"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Database,
  Lock,
  RefreshCw,
  Scale,
  ShieldCheck,
} from "lucide-react";
import { BRAND } from "@/config/brand";
import { fetchSystemBenchmark, type SystemBenchmarkResponse } from "@/lib/api";
import Modal from "@/components/ui/Modal";

interface HowItWorksModalProps {
  open: boolean;
  onClose: () => void;
}

function MetricTile({
  label,
  value,
  tone = "neutral",
}: {
  label: string;
  value: string;
  tone?: "pass" | "neutral";
}) {
  return (
    <div
      className={`rounded-[6px] border p-2.5 ${
        tone === "pass"
          ? "border-pass-border bg-pass-bg"
          : "border-border bg-surface-subtle"
      }`}
    >
      <div className="text-[11px] font-medium text-ink-secondary">{label}</div>
      <div
        className={`mt-0.5 text-base font-semibold tabular-nums ${
          tone === "pass" ? "text-pass-ink" : "text-ink-primary"
        }`}
      >
        {value}
      </div>
    </div>
  );
}

export default function HowItWorksModal({ open, onClose }: HowItWorksModalProps) {
  const [data, setData] = useState<SystemBenchmarkResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadBenchmark = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const payload = await fetchSystemBenchmark(signal);
      setData(payload);
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        return;
      }
      setErrorMsg(
        err instanceof Error && err.message
          ? err.message
          : "Unable to load live benchmark metrics right now.",
      );
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void loadBenchmark(controller.signal);
    return () => controller.abort();
  }, [open, loadBenchmark]);

  const rulePack = data?.rule_pack;
  const scorecard = data?.scorecard;
  const privacy = data?.privacy_notice;
  const roadmap = data?.roadmap ?? [];

  const subtitle = rulePack
    ? `Active Rule-Pack: ${rulePack.rule_pack_id} v${rulePack.version} | ${BRAND.appName} Phase 1 MVP`
    : `Active Rule-Pack: EUDR_SL_RUBBER_2026 | ${BRAND.appName} Phase 1 MVP`;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="How it works & accuracy"
      subtitle={subtitle}
    >
      <div className="flex flex-col gap-5 text-sm leading-6 text-ink-secondary">
        <section className="flex flex-col gap-2.5 rounded-[8px] border border-border bg-surface-subtle p-4">
          <div className="flex items-center gap-2 font-semibold text-ink-primary">
            <Scale className="h-4 w-4 text-brand" aria-hidden="true" />
            <span>1. Deterministic rules first, AI only explains</span>
          </div>
          <p>
            Every boundary check, A-R-P deed conversion, Sri Lanka GN lookup (14,043 HDX ADM4
            polygons), protected forest distance check (WDPA Sri Lanka reserves), RRISL 3-zone
            rubber yield check (
            {rulePack ? `${rulePack.rrisl_green_max_kg_ha_yr.toLocaleString()} / ${rulePack.rrisl_amber_max_kg_ha_yr.toLocaleString()}` : "1,500 / 2,500"}{" "}
            kg/ha/yr), and{" "}
            {rulePack ? rulePack.verdict_cases_count : 8}-case compliance verdict runs in
            deterministic Python code. {BRAND.assistantName} reads documents in RAM, cites EU
            User Guide v3.0 rules, and explains Python outcomes in Sinhala, Tamil, or English, but
            never computes math, invents GPS coordinates, softens a RED or AMBER flag, or signs
            off an export.
          </p>
          {rulePack && (
            <div className="flex flex-wrap gap-2 text-xs">
              <span className="rounded-[6px] border border-border bg-surface px-2.5 py-1 font-medium text-ink-primary">
                Cutoff: {rulePack.cutoff_date}
              </span>
              <span className="rounded-[6px] border border-border bg-surface px-2.5 py-1 font-medium text-ink-primary">
                Country: {rulePack.country_iso} ({rulePack.country_risk_tier} risk)
              </span>
              <span className="rounded-[6px] border border-border bg-surface px-2.5 py-1 font-medium text-ink-primary">
                Polygon threshold: &gt;{rulePack.polygon_threshold_ha.toFixed(1)} ha ({rulePack.decimal_precision} dec)
              </span>
              <span className="rounded-[6px] border border-border bg-surface px-2.5 py-1 font-medium text-ink-primary">
                NAR required: HS {rulePack.hs_nar_required.join(", HS ")}
              </span>
            </div>
          )}
        </section>

        <section className="flex flex-col gap-3 rounded-[8px] border border-border bg-surface p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold text-ink-primary">
              <ShieldCheck className="h-4 w-4 text-brand" aria-hidden="true" />
              <span>2. Live 50-plot Sri Lankan benchmark &amp; satellite baseline</span>
            </div>
            {scorecard && (
              <span className="inline-flex items-center gap-1 rounded-[6px] border border-pass-border bg-pass-bg px-2 py-0.5 text-xs font-medium tabular-nums text-pass-ink">
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {scorecard.passed_cases} / {scorecard.total_cases} passed
                </span>
              </span>
            )}
          </div>

          {loading && !scorecard && (
            <div aria-live="polite" className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {Array.from({ length: 6 }).map((_, idx) => (
                <div
                  key={idx}
                  className="h-14 animate-pulse rounded-[6px] border border-border bg-surface-subtle"
                />
              ))}
            </div>
          )}

          {errorMsg && !scorecard && (
            <div
              role="alert"
              className="flex flex-col gap-2 rounded-[6px] border border-review-border bg-review-bg p-3 text-xs text-review-ink sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{errorMsg}</span>
              </div>
              <button
                type="button"
                onClick={() => void loadBenchmark()}
                className="inline-flex min-h-[48px] shrink-0 items-center gap-1.5 rounded-[6px] border border-review-border bg-surface px-3 font-medium text-review-ink hover:bg-surface-subtle"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Retry</span>
              </button>
            </div>
          )}

          {scorecard && (
            <>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                <MetricTile
                  label="Benchmark Score"
                  value={`${scorecard.passed_cases} / ${scorecard.total_cases}`}
                  tone={scorecard.failed_cases === 0 ? "pass" : "neutral"}
                />
                <MetricTile
                  label="Precision"
                  value={`${scorecard.precision_pct.toFixed(1)}%`}
                  tone="pass"
                />
                <MetricTile
                  label="Recall"
                  value={`${scorecard.recall_pct.toFixed(1)}%`}
                  tone="pass"
                />
                <MetricTile
                  label="Deterministic Math Errors"
                  value={`${scorecard.math_error_rate_pct.toFixed(1)}%`}
                  tone={scorecard.math_error_rate_pct === 0 ? "pass" : "neutral"}
                />
                <MetricTile
                  label="NIC & Phone PII Leakage"
                  value={`${scorecard.pii_leakage_rate_pct.toFixed(1)}%`}
                  tone={scorecard.pii_leakage_rate_pct === 0 ? "pass" : "neutral"}
                />
                <MetricTile
                  label="Cross-Tenant Isolation"
                  value={`${scorecard.cross_tenant_isolation_pct.toFixed(1)}%`}
                  tone={scorecard.cross_tenant_isolation_pct === 100 ? "pass" : "neutral"}
                />
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs tabular-nums text-ink-muted">
                <span>
                  GIS Index: {scorecard.hdx_polygon_count.toLocaleString()} HDX GN polygons,{" "}
                  {scorecard.wdpa_polygon_count.toLocaleString()} WDPA reserves
                </span>
                <span>Avg GIS lookup: {scorecard.gis_avg_latency_ms.toFixed(2)} ms</span>
                <span>Avg case: {scorecard.avg_case_latency_ms.toFixed(2)} ms</span>
              </div>

              <div className="overflow-x-auto rounded-[6px] border border-border">
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="bg-surface-subtle text-ink-primary">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Category</th>
                      <th className="px-3 py-2 font-semibold">Expected Outcome</th>
                      <th className="px-3 py-2 text-right font-semibold">Score</th>
                      <th className="px-3 py-2 text-right font-semibold">Avg</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border bg-surface">
                    {scorecard.categories.map((cat) => (
                      <tr key={cat.key}>
                        <td className="px-3 py-2 font-medium text-ink-primary">{cat.label}</td>
                        <td className="px-3 py-2 text-ink-secondary">{cat.expected_behavior}</td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums text-pass-ink">
                          {cat.passed} / {cat.total}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-ink-muted">
                          {cat.avg_latency_ms.toFixed(2)} ms
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          <ul className="flex list-disc flex-col gap-1 pl-5 text-xs leading-[18px]">
            <li>
              Cutoff baseline: JRC Global Forest Cover 2020 (31 December 2020) combined with
              post-2020 tree cover loss and RADD alerts via Google Earth Engine.
            </li>
            <li>
              Cloud protection: 6-month cloud-masked Sentinel-2 median composites (2020 vs. recent)
              prevent wet-zone monsoon cloud blanks and fail closed on timeouts.
            </li>
          </ul>
        </section>

        <section className="flex flex-col gap-2.5 rounded-[8px] border border-border bg-surface p-4">
          <div className="flex items-center gap-2 font-semibold text-ink-primary">
            <Lock className="h-4 w-4 text-atlas" aria-hidden="true" />
            <span>
              3. Privacy &amp; Data Processors Notice (
              {privacy?.statute ?? "Sri Lanka PDPA, Act No. 9 of 2022"})
            </span>
          </div>

          {privacy && !privacy.billed_api_zero_training && (
            <div
              role="status"
              className="rounded-[6px] border border-review-border bg-review-bg p-2.5 text-xs text-review-ink"
            >
              Development API tier detected: do not upload real personal deeds in this local session.
            </div>
          )}

          <ul className="flex list-disc flex-col gap-1 pl-5 text-xs leading-[18px]">
            {privacy ? (
              <>
                {privacy.highlights.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
                <li>{privacy.tab1_server_storage}</li>
                <li>{privacy.tab2_tenant_storage}</li>
              </>
            ) : (
              <>
                <li>
                  Data minimization &amp; RAM-only photos: Uploaded deed, permit, and canopy photos
                  are processed strictly in server RAM (io.BytesIO) and discarded immediately in a
                  finally block. Zero raw images are saved on disk, Firestore, or logs.
                </li>
                <li>
                  NIC &amp; phone masking: 9-digit and 12-digit Sri Lankan NICs and mobile numbers
                  are masked before responses or logs leave the API boundary.
                </li>
                <li>
                  Tab 1 (/check) stores nothing on the server. Offline phone drafts stay in browser
                  IndexedDB with a 24-hour auto-expiry, auto-purge on sync, and 1-tap phone delete.
                </li>
              </>
            )}
          </ul>

          {privacy && privacy.processors.length > 0 && (
            <div className="grid gap-2 sm:grid-cols-2">
              {privacy.processors.map((proc) => (
                <div
                  key={proc.name}
                  className="rounded-[6px] border border-border bg-surface-subtle p-2.5 text-xs"
                >
                  <div className="font-semibold text-ink-primary">{proc.name}</div>
                  <div className="mt-0.5 text-ink-secondary">{proc.purpose}</div>
                  <div className="mt-0.5 text-[11px] text-ink-muted">{proc.data_scope}</div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="flex flex-col gap-2.5 rounded-[8px] border border-border bg-surface-subtle p-4">
          <div className="flex items-center gap-2 font-semibold text-ink-primary">
            <Database className="h-4 w-4 text-brand" aria-hidden="true" />
            <span>4. Phase 2 &amp; Phase 3 Roadmap Rule-Packs</span>
          </div>
          {roadmap.length > 0 ? (
            <div className="flex flex-col gap-2">
              {roadmap.map((item) => (
                <div
                  key={item.phase}
                  className="flex flex-col gap-1 rounded-[6px] border border-border bg-surface p-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-ink-primary">
                      {item.phase}: {item.title}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-[6px] border px-2 py-0.5 text-[11px] font-medium ${
                        item.status === "Active"
                          ? "border-pass-border bg-pass-bg text-pass-ink"
                          : "border-border bg-surface-subtle text-ink-secondary"
                      }`}
                    >
                      {item.status === "Active" && (
                        <BookOpen className="h-3 w-3" aria-hidden="true" />
                      )}
                      <span>{item.status}</span>
                    </span>
                  </div>
                  <p className="text-ink-secondary">{item.detail}</p>
                </div>
              ))}
            </div>
          ) : (
            <div className="flex flex-wrap gap-2 text-xs">
              <span className="inline-flex items-center gap-1 rounded-[6px] border border-pass-border bg-pass-bg px-2.5 py-1 font-medium text-pass-ink">
                <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Phase 1 Active: EUDR_SL_RUBBER_2026</span>
              </span>
              <span className="rounded-[6px] border border-border bg-surface px-2.5 py-1 text-ink-secondary">
                Phase 2: Timber, Coffee, Cocoa &amp; Commercial Imagery Adapter
              </span>
              <span className="rounded-[6px] border border-border bg-surface px-2.5 py-1 text-ink-secondary">
                Phase 3: Direct RDD Registry Verification API
              </span>
            </div>
          )}
        </section>
      </div>
    </Modal>
  );
}
