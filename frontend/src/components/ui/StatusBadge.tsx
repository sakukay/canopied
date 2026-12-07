import { AlertTriangle, CheckCircle2, ShieldAlert } from "lucide-react";
import type { VerdictType } from "@/lib/api";

interface StatusBadgeProps {
  verdict: VerdictType;
  label?: string;
}

const BADGE_MAP: Record<
  VerdictType,
  {
    wrapper: string;
    defaultLabel: string;
  }
> = {
  GREEN: {
    wrapper: "border-pass-border bg-pass-bg text-pass-ink",
    defaultLabel: "PASS",
  },
  AMBER: {
    wrapper: "border-review-border bg-review-bg text-review-ink",
    defaultLabel: "REVIEW",
  },
  RED: {
    wrapper: "border-block-border bg-block-bg text-block-ink",
    defaultLabel: "BLOCK",
  },
};

export default function StatusBadge({ verdict, label }: StatusBadgeProps) {
  const cfg = BADGE_MAP[verdict];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-[6px] border px-2.5 py-1 text-xs font-semibold ${cfg.wrapper}`}
    >
      {verdict === "GREEN" && <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
      {verdict === "AMBER" && <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
      {verdict === "RED" && <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
      <span>{label ?? cfg.defaultLabel}</span>
    </span>
  );
}
