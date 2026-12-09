"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { Info, MapPin, ShieldCheck, Trees } from "lucide-react";
import { BRAND } from "@/config/brand";
import { PwaInstallButton, PwaServiceWorkerRegistrar } from "@/components/pwa/PwaSupport";
import HowItWorksModal from "@/components/ui/HowItWorksModal";

export default function AppHeader() {
  const pathname = usePathname();
  const [infoOpen, setInfoOpen] = useState(false);

  const onCheck = pathname?.startsWith("/check");
  const onWatch = pathname?.startsWith("/watch");

  if (
    pathname?.startsWith("/shell-preview") ||
    pathname?.startsWith("/check") ||
    pathname?.startsWith("/watch")
  ) {
    return <PwaServiceWorkerRegistrar />;
  }

  return (
    <>
      <PwaServiceWorkerRegistrar />
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-2.5 sm:px-6">
          <Link
            href="/"
            className="flex min-h-[44px] items-center gap-2 text-base font-semibold tracking-tight text-ink-primary"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-[6px] bg-brand-soft text-brand">
              <Trees className="h-4 w-4" aria-hidden="true" />
            </span>
            <span>{BRAND.appName}</span>
          </Link>

          <nav aria-label="Primary navigation" className="flex flex-wrap items-center gap-2">
            <PwaInstallButton />

            <button
              type="button"
              onClick={() => setInfoOpen(true)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[6px] border border-border bg-surface px-3 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:border-border-strong hover:text-ink-primary"
            >
              <Info className="h-4 w-4 text-atlas" aria-hidden="true" />
              <span className="hidden sm:inline">How it works &amp; accuracy</span>
              <span className="sm:hidden">Accuracy</span>
            </button>

            <Link
              href="/check"
              aria-current={onCheck ? "page" : undefined}
              className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-[6px] border px-3 py-1.5 text-sm font-medium transition-colors ${
                onCheck
                  ? "border-brand bg-brand-soft text-brand"
                  : "border-border bg-surface text-ink-primary hover:border-border-strong hover:bg-surface-subtle"
              }`}
            >
              <MapPin className="h-4 w-4 text-brand" aria-hidden="true" />
              <span>Plot Check</span>
            </Link>

            <Link
              href="/watch"
              aria-current={onWatch ? "page" : undefined}
              className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-[6px] px-3 py-1.5 text-sm font-medium transition-colors ${
                onWatch
                  ? "bg-brand-hover text-white"
                  : "bg-brand text-white hover:bg-brand-hover"
              }`}
            >
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              <span>Forest Watch</span>
            </Link>
          </nav>
        </div>
      </header>

      <HowItWorksModal open={infoOpen} onClose={() => setInfoOpen(false)} />
    </>
  );
}
