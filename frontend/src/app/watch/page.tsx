import Link from "next/link";
import { ArrowLeft, FileCheck2, Map, Scale } from "lucide-react";

export default function SupplyWatchPage() {
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-[-0.02em] text-ink-primary sm:text-[28px] sm:leading-[34px]">
            Supply &amp; Forest Watch
          </h1>
          <p className="text-sm text-ink-secondary">
            For exporters, auditors, and forest watchdogs. Monitor multi-plot supply batches
            and verify forest-free compliance.
          </p>
        </div>
        <Link
          href="/"
          className="inline-flex min-h-[40px] items-center gap-2 rounded-[6px] border border-border bg-surface px-3 text-sm font-medium text-ink-primary hover:border-border-strong"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Home</span>
        </Link>
      </div>

      <section className="grid gap-4 sm:grid-cols-3">
        <div className="flex flex-col gap-2 rounded-[8px] border border-border bg-surface p-5">
          <div className="flex items-center gap-2 text-sm font-semibold text-ink-primary">
            <Map className="h-4 w-4 text-brand" aria-hidden="true" />
            <span>Forest map</span>
          </div>
          <p className="text-sm text-ink-secondary">
            Protected forest overlays, batch audits, and live clearing alerts.
          </p>
        </div>

        <div className="flex flex-col gap-2 rounded-[8px] border border-border bg-surface p-5">
          <div className="flex items-center gap-2 text-sm font-semibold text-ink-primary">
            <Scale className="h-4 w-4 text-brand" aria-hidden="true" />
            <span>Volume checks</span>
          </div>
          <p className="text-sm text-ink-secondary">
            Annual per-plot ledger and regional rubber yield verification.
          </p>
        </div>

        <div className="flex flex-col gap-2 rounded-[8px] border border-border bg-surface p-5">
          <div className="flex items-center gap-2 text-sm font-semibold text-ink-primary">
            <FileCheck2 className="h-4 w-4 text-brand" aria-hidden="true" />
            <span>Export for EU (TRACES)</span>
          </div>
          <p className="text-sm text-ink-secondary">
            Human compliance officer sign-off and tamper-evident audit records.
          </p>
        </div>
      </section>
    </div>
  );
}
