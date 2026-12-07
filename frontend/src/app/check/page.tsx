import Link from "next/link";
import { ArrowLeft, Camera, MapPin, WifiOff } from "lucide-react";
import { BRAND } from "@/config/brand";

export default function PlotCheckPage() {
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6 px-4 py-6 sm:px-6">
      <div className="flex items-center justify-between gap-3">
        <Link
          href="/"
          className="inline-flex min-h-[48px] items-center gap-2 rounded-[6px] border border-border bg-surface px-3 text-sm font-medium text-ink-primary hover:border-border-strong"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Back</span>
        </Link>
        <span className="rounded-[6px] bg-pass-bg px-3 py-1.5 text-xs font-medium text-pass-ink border border-pass-border">
          Zero Login
        </span>
      </div>

      <section className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-[-0.02em] text-ink-primary">
          Forest-Safe Plot Check
        </h1>
        <p className="text-[15px] leading-6 text-ink-secondary">
          For farmers, collectors, and field officers. Check one plot against protected
          forest boundaries and 2020 tree cover.
        </p>
      </section>

      <section className="flex flex-col gap-4 rounded-[8px] border border-border bg-surface p-5">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[6px] bg-atlas-soft text-atlas">
            <Camera className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="flex flex-col gap-1">
            <h2 className="text-[15px] font-semibold text-ink-primary">
              {BRAND.assistantName} Intake Ready
            </h2>
            <p className="text-sm leading-5 text-ink-secondary">
              Map capture, deed photo reading, and offline draft storage are scheduled in
              upcoming slices.
            </p>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex min-h-[48px] items-center gap-2 rounded-[6px] border border-border bg-surface-subtle px-4 py-3 text-sm font-medium text-ink-primary">
            <MapPin className="h-4 w-4 text-brand" aria-hidden="true" />
            <span>Capture My Location</span>
          </div>
          <div className="flex min-h-[48px] items-center gap-2 rounded-[6px] border border-border bg-surface-subtle px-4 py-3 text-sm font-medium text-ink-primary">
            <WifiOff className="h-4 w-4 text-ink-secondary" aria-hidden="true" />
            <span>Offline Queue Ready</span>
          </div>
        </div>
      </section>
    </div>
  );
}
