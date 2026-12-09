"use client";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";

export interface PopoverMenuProps {
  open: boolean;
  anchorRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  side?: "right" | "bottom-right" | "bottom-left" | "top-left";
  ariaLabel?: string;
  className?: string;
  children: ReactNode;
}

export function PopoverMenu({
  open,
  anchorRef,
  onClose,
  side = "right",
  ariaLabel = "Menu",
  className = "",
  children,
}: PopoverMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [mounted, setMounted] = useState(false);
  const [coords, setCoords] = useState<CSSProperties>({});

  useEffect(() => {
    setMounted(true);
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    const anchor = anchorRef.current;
    if (!anchor) return;

    let rafId = 0;
    const clampToViewport = () => {
      const pad = 12;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const r = anchor.getBoundingClientRect();

      const next: CSSProperties = {
        maxWidth: `${Math.max(180, vw - pad * 2)}px`,
        maxHeight: `${Math.max(160, vh - pad * 2)}px`,
        overflowY: "auto",
      };

      if (side === "right") {
        next.left = `${r.right + 10}px`;
        next.bottom = `${vh - r.bottom}px`;
      } else if (side === "top-left") {
        next.left = `${r.left}px`;
        next.bottom = `${vh - r.top + 8}px`;
      } else if (side === "bottom-left") {
        next.left = `${r.left}px`;
        next.top = `${r.bottom + 8}px`;
      } else {
        next.right = `${vw - r.right}px`;
        next.top = `${r.bottom + 8}px`;
      }

      setCoords(next);

      rafId = window.requestAnimationFrame(() => {
        const el = menuRef.current;
        if (!el) return;
        const q = el.getBoundingClientRect();
        const clamped: CSSProperties = { ...next };

        if (q.right > vw - pad) {
          clamped.right = "auto";
          clamped.left = `${Math.max(pad, vw - pad - q.width)}px`;
        }
        if (q.left < pad) {
          clamped.right = "auto";
          clamped.left = `${pad}px`;
        }
        if (q.bottom > vh - pad && q.height < vh) {
          clamped.bottom = "auto";
          clamped.top = `${Math.max(pad, vh - pad - q.height)}px`;
        }
        if (q.top < pad) {
          clamped.bottom = "auto";
          clamped.top = `${pad}px`;
        }

        setCoords(clamped);
      });
    };

    clampToViewport();
    window.addEventListener("resize", clampToViewport);
    window.addEventListener("scroll", clampToViewport, true);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", clampToViewport);
      window.removeEventListener("scroll", clampToViewport, true);
    };
  }, [open, anchorRef, side]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (
        menuRef.current &&
        target &&
        !menuRef.current.contains(target) &&
        anchorRef.current &&
        !anchorRef.current.contains(target)
      ) {
        onClose();
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, anchorRef, onClose]);

  if (!mounted || !open) return null;

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label={ariaLabel}
      style={coords}
      className={`menu on ${className}`.trim()}
    >
      {children}
    </div>,
    document.body,
  );
}
