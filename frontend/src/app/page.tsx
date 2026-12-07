import Link from "next/link";
import { ChevronRight, MapPin, ShieldCheck, Trees } from "lucide-react";
import { BRAND } from "@/config/brand";
import HomeInfoTrigger from "@/components/layout/HomeInfoTrigger";

export default function HomePage() {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-8 px-4 py-8 sm:px-6 sm:py-14">
      <section className="flex flex-col gap-3">
        <div className="inline-flex w-fit items-center gap-2 rounded-[6px] border border-pass-border bg-pass-bg px-3 py-1 text-xs font-medium text-pass-ink">
          <Trees className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Sri Lanka Forest-Free Rubber Verification</span>
        </div>
        <h1 className="max-w-3xl text-2xl font-semibold tracking-[-0.02em] text-ink-primary sm:text-[28px] sm:leading-[34px]">
          {BRAND.tagline}
        </h1>
        <p className="max-w-2xl text-[15px] leading-6 text-ink-secondary">
          Verify smallholder rubber plots before purchase, protect Sri Lankan rainforest reserves,
          and keep compliant farmers selling with deterministic EUDR evidence.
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
            <div className="flex flex-col gap-1">
              <h2 className="text-[18px] font-semibold leading-[26px] text-ink-primary">
                Forest-Safe Plot Check
              </h2>
              <span className="text-xs font-medium text-pass-ink">
                Zero login | Installable mobile PWA | EN / සිංහල / தமிழ்
              </span>
            </div>
            <p className="text-sm leading-6 text-ink-secondary">
              For farmers, collectors, and field officers. Check one rubber plot with GPS or map
              corners, RAM-only deed reading, and Sinhala, Tamil, or English guidance.
            </p>
          </div>
          <span className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[6px] border border-border-strong bg-surface-subtle px-4 text-sm font-medium text-ink-primary transition-colors group-hover:bg-surface">
            <span>Open Plot Check</span>
            <ChevronRight className="h-4 w-4 text-brand" aria-hidden="true" />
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
            <div className="flex flex-col gap-1">
              <h2 className="text-[18px] font-semibold leading-[26px] text-ink-primary">
                Supply &amp; Forest Watch
              </h2>
              <span className="text-xs font-medium text-atlas">
                Exporters, auditors &amp; forest watchdogs
              </span>
            </div>
            <p className="text-sm leading-6 text-ink-secondary">
              Monitor multi-plot supply batches on satellite maps, verify replanting evidence, check
              RRISL annual volume limits, and sign off EU TRACES exports.
            </p>
          </div>
          <span className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[6px] bg-brand px-4 text-sm font-medium text-white transition-colors group-hover:bg-brand-hover">
            <span>Open Supply Watch</span>
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </span>
        </Link>
      </section>

      <section className="flex flex-wrap items-center justify-between gap-4 rounded-[8px] border border-border bg-surface px-5 py-4">
        <div className="flex flex-col gap-0.5">
          <p className="text-sm font-medium text-ink-primary">
            Built for 30 December 2026 EU Deforestation Regulation readiness
          </p>
          <p className="text-xs text-ink-secondary">
            100% deterministic geometry &amp; verdict engine, Sri Lanka PDPA 2022 RAM-only photo
            handling, and zero AI verdict overrides.
          </p>
        </div>
        <HomeInfoTrigger />
      </section>
    </div>
  );
}
