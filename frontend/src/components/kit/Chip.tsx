"use client";

import type { HTMLAttributes, ReactNode } from "react";

export type ChipVariant =
  | "default"
  | "line"
  | "pass"
  | "review"
  | "block"
  | "lime"
  | "dark";

export type StatusTone = "pass" | "review" | "block";

export function StatusDot({
  tone,
  className = "",
}: {
  tone: StatusTone;
  className?: string;
}) {
  return <span className={`dot ${tone} ${className}`.trim()} aria-hidden="true" />;
}

export interface ChipProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: ChipVariant;
  dot?: StatusTone;
  icon?: ReactNode;
}

export function Chip({
  variant = "default",
  dot,
  icon,
  className = "",
  children,
  ...rest
}: ChipProps) {
  const classes = ["chip"];
  if (variant === "line") classes.push("chip-line");
  if (variant === "pass") classes.push("st-pass");
  if (variant === "review") classes.push("st-review");
  if (variant === "block") classes.push("st-block");
  if (variant === "lime") classes.push("chip-lime");
  if (variant === "dark") classes.push("chip-dark");
  if (className) classes.push(className);

  return (
    <span className={classes.join(" ")} {...rest}>
      {dot ? <StatusDot tone={dot} /> : null}
      {icon ? (
        <span aria-hidden="true" className="inline-flex items-center">
          {icon}
        </span>
      ) : null}
      {children}
    </span>
  );
}

export function DesignOnlyBadge({
  label = "design only",
  className = "",
}: {
  label?: string;
  className?: string;
}) {
  return <span className={`design-only ${className}`.trim()}>{label}</span>;
}
