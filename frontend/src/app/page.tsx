import Link from "next/link";
import { ArrowRight, MapPin, ShieldCheck } from "lucide-react";
import { BRAND } from "@/config/brand";

export default function HomePage() {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-8 px-4 py-10 sm:px-6 sm:py-16">
      <section className="flex flex-col gap-3">
        <p className="text-xs font-medium uppercase tracking-wider text-brand">
          Sri Lanka Forest-Free Rubber Platform
        </p>
        <h1 className="max-w-3xl text-2xl font-semibold tracking-[-0.02em] text-ink-primary sm:text-[28px] sm:leading-[34px]">
          {BRAND.tagline}
        </h1>
        <p className="max-w-2xl text-sm leading-6 text-ink-secondary sm:text-[15px]">
          Verify smallholder rubber plots before purchase, protect Sri Lankan rainforest
          reserves, and keep compliant farmers selling with clear due-diligence evidence.
        </p>
      </section>

      <section className="grid gap-4 sm:grid-cols-2">
        <Link
          href="/check"
          className="group flex flex-col justify-between gap-6 rounded-[8px] border border-border bg-surface p-6 transition-colors hover:border-border-strong"
        >
          <div className="flex flex-col gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-[6px] bg-brand-soft text-brand">
              <MapPin className="h-5 w-5" aria-hidden="true" />
            </div>
            <h2 className="text-lg font-semibold text-ink-primary">
              Forest-Safe Plot Check
            </h2>
            <p className="text-sm leading-6 text-ink-secondary">
              For farmers, collectors, and field officers. Check one plot with zero login,
              offline draft support, and Sinhala, Tamil, or English guidance.
            </p>
          </div>
          <span className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[6px] border border-border bg-surface-subtle px-4 text-sm font-medium text-ink-primary transition-colors group-hover:border-border-strong">
            <span>Open Plot Check</span>
            <ArrowRight className="h-4 w-4 text-brand" aria-hidden="true" />
          </span>
        </Link>

        <Link
          href="/watch"
          className="group flex flex-col justify-between gap-6 rounded-[8px] border border-border bg-surface p-6 transition-colors hover:border-border-strong"
        >
          <div className="flex flex-col gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-[6px] bg-atlas-soft text-atlas">
              <ShieldCheck className="h-5 w-5" aria-hidden="true" />
            </div>
            <h2 className="text-lg font-semibold text-ink-primary">
              Supply &amp; Forest Watch
            </h2>
            <p className="text-sm leading-6 text-ink-secondary">
              For exporters, compliance teams, and forest watchdogs. Monitor batches, verify
              replanting evidence, check annual volume limits, and export EU records.
            </p>
          </div>
          <span className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[6px] bg-brand px-4 text-sm font-medium text-white transition-colors group-hover:bg-brand-hover">
            <span>Open Supply Watch</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </span>
        </Link>
      </section>
    </div>
  );
}
