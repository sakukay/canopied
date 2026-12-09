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
    const updatePosition = () => {
      const r = anchor.getBoundingClientRect();
      if (side === "right") {
        setCoords({
          left: `${Math.min(window.innerWidth - 250, r.right + 10)}px`,
          bottom: `${Math.max(12, window.innerHeight - r.bottom)}px`,
        });
      } else if (side === "top-left") {
        setCoords({
          left: `${Math.max(12, r.left)}px`,
          bottom: `${Math.max(12, window.innerHeight - r.top + 8)}px`,
        });
      } else if (side === "bottom-left") {
        setCoords({
          left: `${Math.max(12, r.left)}px`,
          top: `${Math.min(window.innerHeight - 120, r.bottom + 8)}px`,
        });
      } else {
        setCoords({
          right: `${Math.max(12, window.innerWidth - r.right)}px`,
          top: `${Math.min(window.innerHeight - 120, r.bottom + 8)}px`,
        });
      }
    };
    updatePosition();
    window.addEventListener("resize", updatePosition);
    return () => window.removeEventListener("resize", updatePosition);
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
