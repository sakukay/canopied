"use client";

import { useEffect, useState } from "react";

export interface CountUpNumberProps {
  value: number;
  decimals?: number;
  durationMs?: number;
  className?: string;
}

function formatNumber(val: number, decimals: number): string {
  return Number(val).toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function CountUpNumber({
  value,
  decimals = 0,
  durationMs = 900,
  className = "",
}: CountUpNumberProps) {
  const [display, setDisplay] = useState<string>(() =>
    formatNumber(value, decimals),
  );

  useEffect(() => {
    if (
      typeof window === "undefined" ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
      durationMs <= 0
    ) {
      setDisplay(formatNumber(value, decimals));
      return;
    }

    let rafId = 0;
    const t0 = performance.now();

    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / durationMs);
      const eased = 1 - Math.pow(1 - p, 3);
      setDisplay(formatNumber(value * eased, decimals));
      if (p < 1) {
        rafId = window.requestAnimationFrame(step);
      }
    };

    rafId = window.requestAnimationFrame(step);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [value, decimals, durationMs]);

  return <span className={`num ${className}`.trim()}>{display}</span>;
}
