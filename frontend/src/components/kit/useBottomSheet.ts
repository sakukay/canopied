"use client";

import {
  createElement,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from "react";

export type BottomSheetSnapName = "peek" | "half" | "full";

export interface UseBottomSheetOptions {
  panelRef: RefObject<HTMLElement | null>;
  active?: boolean;
  start?: number;
  snaps: () => number[];
  onChange?: (idx: number, height: number) => void;
  dragAriaLabel?: string;
}

export interface BottomSheetHandleProps {
  className: string;
  role: "button";
  tabIndex: number;
  "aria-label": string;
  onPointerDown: (e: PointerEvent<HTMLDivElement>) => void;
  onPointerMove: (e: PointerEvent<HTMLDivElement>) => void;
  onPointerUp: (e: PointerEvent<HTMLDivElement>) => void;
  onPointerCancel: () => void;
  onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => void;
}

export interface BottomSheetController {
  set: (index: number, anim?: boolean) => void;
  idx: number;
  snap: BottomSheetSnapName;
  handleProps: BottomSheetHandleProps;
}

const SNAP_NAMES: readonly BottomSheetSnapName[] = ["peek", "half", "full"];

export function useBottomSheet({
  panelRef,
  active = true,
  start = 1,
  snaps,
  onChange,
  dragAriaLabel = "Drag to resize",
}: UseBottomSheetOptions): BottomSheetController {
  const snapsRef = useRef(snaps);
  snapsRef.current = snaps;

  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const [idx, setIdx] = useState(start);
  const idxRef = useRef(start);

  const dragRef = useRef({
    dragging: false,
    moved: false,
    y0: 0,
    h0: 0,
    t0: 0,
  });

  const set = useCallback(
    (rawIndex: number, anim = true) => {
      const el = panelRef.current;
      if (!el || typeof window === "undefined") return;

      const mq = window.matchMedia("(max-width:760px)");
      if (!mq.matches) {
        el.style.height = "";
        el.style.transition = "";
        delete el.dataset.snap;
        return;
      }

      const sn = snapsRef.current();
      if (!sn.length) return;

      const clamped = Math.max(0, Math.min(sn.length - 1, rawIndex));
      idxRef.current = clamped;
      setIdx(clamped);

      const reduced = window.matchMedia(
        "(prefers-reduced-motion: reduce)",
      ).matches;
      el.style.transition =
        anim && !reduced ? "height .36s cubic-bezier(.22,1,.36,1)" : "none";
      el.style.height = `${sn[clamped]}px`;
      el.dataset.snap = SNAP_NAMES[clamped] ?? String(clamped);
      onChangeRef.current?.(clamped, sn[clamped]);
    },
    [panelRef],
  );

  useEffect(() => {
    if (typeof window === "undefined" || !active) return;
    const mq = window.matchMedia("(max-width:760px)");
    const el = panelRef.current;

    set(idxRef.current, false);

    const handleResizeOrQuery = () => {
      set(idxRef.current, false);
    };

    window.addEventListener("resize", handleResizeOrQuery);
    mq.addEventListener("change", handleResizeOrQuery);
    return () => {
      window.removeEventListener("resize", handleResizeOrQuery);
      mq.removeEventListener("change", handleResizeOrQuery);
      if (el) {
        el.style.height = "";
        el.style.transition = "";
        delete el.dataset.snap;
      }
    };
  }, [active, panelRef, set]);

  const onPointerDown = useCallback(
    (e: PointerEvent<HTMLDivElement>) => {
      if (typeof window === "undefined") return;
      const mq = window.matchMedia("(max-width:760px)");
      if (!mq.matches) return;

      const el = panelRef.current;
      if (!el) return;

      dragRef.current = {
        dragging: true,
        moved: false,
        y0: e.clientY,
        h0: el.getBoundingClientRect().height,
        t0: performance.now(),
      };
      e.currentTarget.setPointerCapture(e.pointerId);
      el.style.transition = "none";
    },
    [panelRef],
  );

  const onPointerMove = useCallback(
    (e: PointerEvent<HTMLDivElement>) => {
      const d = dragRef.current;
      if (!d.dragging) return;
      const el = panelRef.current;
      if (!el) return;

      const dy = e.clientY - d.y0;
      if (Math.abs(dy) > 4) d.moved = true;
      const sn = snapsRef.current();
      if (!sn.length) return;
      const minH = sn[0] - 20;
      const maxH = sn[sn.length - 1] + 10;
      el.style.height = `${Math.max(minH, Math.min(maxH, d.h0 - dy))}px`;
    },
    [panelRef],
  );

  const onPointerUp = useCallback(
    (e: PointerEvent<HTMLDivElement>) => {
      const d = dragRef.current;
      if (!d.dragging) return;
      d.dragging = false;

      const sn = snapsRef.current();
      if (!sn.length) return;

      if (!d.moved) {
        set(idxRef.current >= sn.length - 1 ? 0 : idxRef.current + 1);
        return;
      }

      const el = panelRef.current;
      if (!el) return;

      const cur = el.getBoundingClientRect().height;
      const v = (d.y0 - e.clientY) / Math.max(1, performance.now() - d.t0);
      let best = sn.reduce(
        (b, s, i) => (Math.abs(s - cur) < Math.abs(sn[b] - cur) ? i : b),
        0,
      );
      if (Math.abs(v) > 0.5) {
        best = Math.max(
          0,
          Math.min(sn.length - 1, v > 0 ? idxRef.current + 1 : idxRef.current - 1),
        );
      }
      set(best);
    },
    [panelRef, set],
  );

  const onPointerCancel = useCallback(() => {
    if (!dragRef.current.dragging) return;
    dragRef.current.dragging = false;
    set(idxRef.current, true);
  }, [set]);

  const onKeyDown = useCallback(
    (e: KeyboardEvent<HTMLDivElement>) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      const sn = snapsRef.current();
      if (!sn.length) return;
      set(idxRef.current >= sn.length - 1 ? 0 : idxRef.current + 1);
    },
    [set],
  );

  const handleProps = useMemo<BottomSheetHandleProps>(
    () => ({
      className: "sh-handle",
      role: "button",
      tabIndex: 0,
      "aria-label": dragAriaLabel,
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel,
      onKeyDown,
    }),
    [dragAriaLabel, onKeyDown, onPointerCancel, onPointerDown, onPointerMove, onPointerUp],
  );

  return {
    set,
    idx,
    snap: SNAP_NAMES[idx] ?? "half",
    handleProps,
  };
}

export function BottomSheetHandle({
  controller,
}: {
  controller: BottomSheetController;
}) {
  return createElement(
    "div",
    controller.handleProps,
    createElement("span", { "aria-hidden": true }),
  );
}
