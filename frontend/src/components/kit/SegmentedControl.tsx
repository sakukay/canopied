"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

export interface SegmentedOption<T extends string> {
  value: T;
  label: ReactNode;
  icon?: ReactNode;
  badge?: ReactNode;
  ariaLabel?: string;
}

export interface SegmentedControlProps<T extends string> {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  tone?: "light" | "white" | "dark";
  ariaLabel: string;
  className?: string;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  tone = "light",
  ariaLabel,
  className = "",
}: SegmentedControlProps<T>) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const buttonRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [indicator, setIndicator] = useState<{ left: number; width: number }>({
    left: 0,
    width: 0,
  });

  const measure = useCallback(() => {
    const activeBtn = buttonRefs.current[value];
    if (!activeBtn) return;
    setIndicator({
      left: activeBtn.offsetLeft,
      width: activeBtn.offsetWidth,
    });
  }, [value]);

  useLayoutEffect(() => {
    measure();
  }, [measure, options]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      measure();
    });
    observer.observe(root);
    for (const btn of Object.values(buttonRefs.current)) {
      if (btn) observer.observe(btn);
    }
    if (typeof document !== "undefined" && document.fonts?.ready) {
      void document.fonts.ready.then(() => measure());
    }
    return () => observer.disconnect();
  }, [measure, options]);

  const classes = ["seg"];
  if (tone === "dark") classes.push("dark");
  if (tone === "white") classes.push("white");
  if (className) classes.push(className);

  return (
    <div ref={rootRef} className={classes.join(" ")} role="tablist" aria-label={ariaLabel}>
      <span
        className="ind"
        aria-hidden="true"
        style={{
          left: `${indicator.left}px`,
          width: `${indicator.width}px`,
          opacity: indicator.width > 0 ? 1 : 0,
        }}
      />
      {options.map((opt) => {
        const selected = opt.value === value;
        return (
          <button
            key={opt.value}
            ref={(el) => {
              buttonRefs.current[opt.value] = el;
            }}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-label={opt.ariaLabel}
            onClick={() => onChange(opt.value)}
          >
            {opt.icon ? (
              <span aria-hidden="true" className="inline-flex items-center">
                {opt.icon}
              </span>
            ) : null}
            <span>{opt.label}</span>
            {opt.badge}
          </button>
        );
      })}
    </div>
  );
}
