"use client";

import type { CSSProperties } from "react";

export type AssistantOrbSize = "xs" | "sm" | "md" | "xl";
export type AssistantOrbState = "idle" | "thinking" | "listening" | "speaking";

export interface AssistantOrbProps {
  size?: AssistantOrbSize;
  state?: AssistantOrbState;
  customPx?: number;
  className?: string;
}

export function AssistantOrb({
  size = "sm",
  state = "idle",
  customPx,
  className = "",
}: AssistantOrbProps) {
  const classes = ["orb", size];
  if (className) classes.push(className);

  const style: CSSProperties | undefined = customPx
    ? ({ "--s": `${customPx}px` } as CSSProperties)
    : undefined;

  return (
    <span
      className={classes.join(" ")}
      data-state={state === "idle" ? undefined : state}
      style={style}
      aria-hidden="true"
    />
  );
}

export default AssistantOrb;
