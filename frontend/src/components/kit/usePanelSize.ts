"use client";

import { useCallback, useEffect, useState } from "react";
import {
  readPanelSize,
  restoreOpenSize,
  toggleWideSize,
  writePanelSize,
  type PanelSize,
} from "@/lib/panelSize";

export type { PanelSize };

export function usePanelSize(panelKey: string, initialFallback: PanelSize = "normal") {
  const [size, setSizeState] = useState<PanelSize>(initialFallback);
  const [lastOpen, setLastOpen] = useState<"normal" | "wide">(
    initialFallback === "wide" ? "wide" : "normal",
  );

  useEffect(() => {
    const stored = readPanelSize(panelKey, undefined, initialFallback);
    setSizeState(stored);
    if (stored !== "min") {
      setLastOpen(stored);
    }
  }, [panelKey, initialFallback]);

  const setSize = useCallback(
    (next: PanelSize) => {
      setSizeState(next);
      if (next !== "min") {
        setLastOpen(next);
      }
      writePanelSize(panelKey, next);
    },
    [panelKey],
  );

  const toggleWide = useCallback(() => {
    setSize(toggleWideSize(size));
  }, [size, setSize]);

  const minimize = useCallback(() => {
    setSize("min");
  }, [setSize]);

  const restore = useCallback(() => {
    setSize(restoreOpenSize(lastOpen));
  }, [lastOpen, setSize]);

  return {
    size,
    setSize,
    toggleWide,
    minimize,
    restore,
    isWide: size === "wide",
    isMinimized: size === "min",
  };
}
