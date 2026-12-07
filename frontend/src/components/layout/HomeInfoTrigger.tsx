"use client";

import { useState } from "react";
import { Info } from "lucide-react";
import HowItWorksModal from "@/components/ui/HowItWorksModal";

export default function HomeInfoTrigger() {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex min-h-[48px] items-center gap-2 rounded-[6px] border border-border bg-surface px-4 text-sm font-medium text-ink-primary transition-colors hover:border-border-strong hover:bg-surface-subtle"
      >
        <Info className="h-4 w-4 text-atlas" aria-hidden="true" />
        <span>How it works &amp; accuracy</span>
      </button>
      <HowItWorksModal open={open} onClose={() => setOpen(false)} />
    </>
  );
}
