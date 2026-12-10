"use client";

import type { ReactNode } from "react";
import {
  CheckCircle,
  Info,
  WarningCircle,
  XCircle,
} from "@phosphor-icons/react";

export type StatusBannerTone = "pass" | "review" | "block" | "info";

export interface StatusBannerProps {
  tone?: StatusBannerTone;
  title?: string;
  children: ReactNode;
  action?: ReactNode;
  role?: "status" | "alert";
  className?: string;
}

const TONE_STYLES: Record<
  StatusBannerTone,
  { bg: string; color: string; icon: ReactNode }
> = {
  pass: {
    bg: "var(--pass-bg)",
    color: "var(--pass)",
    icon: <CheckCircle size={18} weight="fill" aria-hidden="true" />,
  },
  review: {
    bg: "var(--review-bg)",
    color: "var(--review)",
    icon: <WarningCircle size={18} weight="fill" aria-hidden="true" />,
  },
  block: {
    bg: "var(--block-bg)",
    color: "var(--block)",
    icon: <XCircle size={18} weight="fill" aria-hidden="true" />,
  },
  info: {
    bg: "var(--surface-2)",
    color: "var(--ink-2)",
    icon: <Info size={18} weight="fill" aria-hidden="true" />,
  },
};

export function StatusBanner({
  tone = "info",
  title,
  children,
  action,
  role,
  className = "",
}: StatusBannerProps) {
  const style = TONE_STYLES[tone];
  const resolvedRole = role ?? (tone === "block" ? "alert" : "status");

  return (
    <div
      role={resolvedRole}
      className={`flex flex-wrap items-start gap-2.5 rounded-[14px] px-3.5 py-2.5 text-[13px] leading-5 ${className}`.trim()}
      style={{ background: style.bg, color: style.color }}
    >
      <span className="mt-0.5 shrink-0">{style.icon}</span>
      <div className="min-w-0 flex-1">
        {title ? <b className="block font-semibold">{title}</b> : null}
        <div>{children}</div>
      </div>
      {action ? <div className="shrink-0 self-center">{action}</div> : null}
    </div>
  );
}

export default StatusBanner;
