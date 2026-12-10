"use client";

import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import {
  ArrowsInLineHorizontal,
  ArrowsOutLineHorizontal,
  CaretLineLeft,
  CaretLineRight,
} from "@phosphor-icons/react";
import { IconButton } from "./Button";
import { usePanelSize, type PanelSize } from "./usePanelSize";

export interface PanelProps {
  panelKey?: string;
  panelRef?: RefObject<HTMLElement | null>;
  topSlot?: ReactNode;
  tabLabel?: string;
  tabIcon?: ReactNode;
  tabTop?: string;
  size?: PanelSize;
  onSizeChange?: (next: PanelSize) => void;
  sizerEnabled?: boolean;
  className?: string;
  children: ReactNode;
  ariaLabel?: string;
  inert?: boolean;
  ariaHidden?: boolean;
}

export function Panel({
  panelKey = "panel",
  panelRef,
  topSlot,
  tabLabel = "Open panel",
  tabIcon,
  tabTop,
  size: controlledSize,
  onSizeChange,
  sizerEnabled = false,
  className = "",
  children,
  ariaLabel,
  inert = false,
  ariaHidden = false,
}: PanelProps) {
  const internal = usePanelSize(panelKey);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const currentSize = controlledSize ?? internal.size;
  const isWide = currentSize === "wide";
  const isMin = currentSize === "min";
  const lastOpenRef = useRef<"normal" | "wide">(isWide ? "wide" : "normal");

  useEffect(() => {
    if (currentSize !== "min") {
      lastOpenRef.current = currentSize;
    }
  }, [currentSize]);

  function handleToggleWide() {
    const next: PanelSize = isWide ? "normal" : "wide";
    if (onSizeChange) {
      onSizeChange(next);
    } else {
      internal.setSize(next);
    }
  }

  function handleMinimize() {
    if (onSizeChange) {
      onSizeChange("min");
    } else {
      internal.minimize();
    }
  }

  function handleRestore() {
    if (onSizeChange) {
      onSizeChange(lastOpenRef.current);
    } else {
      internal.restore();
    }
  }

  const classes = ["panel"];
  if (isWide) classes.push("wide");
  if (isMin) classes.push("min");
  if (className) classes.push(className);

  const sizerControls = sizerEnabled ? (
    <div className="psz">
      <IconButton
        flat
        sm
        onClick={handleToggleWide}
        aria-label={isWide ? "Make narrower" : "Make wider"}
        title={isWide ? "Make narrower" : "Make wider"}
      >
        {isWide ? (
          <ArrowsInLineHorizontal size={16} weight="light" aria-hidden="true" />
        ) : (
          <ArrowsOutLineHorizontal size={16} weight="light" aria-hidden="true" />
        )}
      </IconButton>
      <IconButton
        flat
        sm
        onClick={handleMinimize}
        aria-label="Collapse panel"
        title="Collapse panel"
      >
        <CaretLineLeft size={16} weight="light" aria-hidden="true" />
      </IconButton>
    </div>
  ) : null;

  return (
    <>
      <section
        ref={panelRef}
        className={classes.join(" ")}
        aria-label={ariaLabel}
        aria-hidden={ariaHidden || undefined}
        inert={inert}
      >
        {topSlot}
        {sizerControls}
        {children}
      </section>
      {sizerEnabled && mounted
        ? createPortal(
            <button
              type="button"
              className={`ptab ${isMin ? "on" : ""}`.trim()}
              style={tabTop ? { top: tabTop } : undefined}
              onClick={handleRestore}
              aria-label={`Open ${tabLabel}`}
            >
              {tabIcon ? (
                <span aria-hidden="true" className="inline-flex items-center">
                  {tabIcon}
                </span>
              ) : null}
              <span>{tabLabel}</span>
              <CaretLineRight size={16} weight="light" aria-hidden="true" />
            </button>,
            document.body,
          )
        : null}
    </>
  );
}
