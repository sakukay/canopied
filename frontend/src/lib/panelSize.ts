export type PanelSize = "normal" | "wide" | "min";

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const SIZE_STORAGE_PREFIX = "cnp.size-";

export function isPanelSize(value: unknown): value is PanelSize {
  return value === "normal" || value === "wide" || value === "min";
}

export function getPanelStorageKey(panelKey: string): string {
  return `${SIZE_STORAGE_PREFIX}${panelKey}`;
}

export function readPanelSize(
  panelKey: string,
  storage?: StorageLike | null,
  fallback: PanelSize = "normal",
): PanelSize {
  const target =
    storage ?? (typeof window !== "undefined" ? window.localStorage : null);
  if (!target) return fallback;
  try {
    const raw = target.getItem(getPanelStorageKey(panelKey));
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as unknown;
    return isPanelSize(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

export function writePanelSize(
  panelKey: string,
  size: PanelSize,
  storage?: StorageLike | null,
): void {
  const target =
    storage ?? (typeof window !== "undefined" ? window.localStorage : null);
  if (!target) return;
  try {
    target.setItem(getPanelStorageKey(panelKey), JSON.stringify(size));
  } catch {
    // Ignore storage quota or private browsing errors.
  }
}

export function toggleWideSize(current: PanelSize): PanelSize {
  return current === "wide" ? "normal" : "wide";
}

export function restoreOpenSize(lastOpen: PanelSize): "normal" | "wide" {
  return lastOpen === "wide" ? "wide" : "normal";
}
