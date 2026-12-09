"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "@phosphor-icons/react";
import { IconButton } from "./Button";

export interface DialogModalProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  subtitle?: ReactNode;
  wide?: boolean;
  actions?: ReactNode;
  closeLabel?: string;
  children: ReactNode;
}

export function DialogModal({
  open,
  onClose,
  title,
  subtitle,
  wide = false,
  actions,
  closeLabel = "Close",
  children,
}: DialogModalProps) {
  const [mounted, setMounted] = useState(false);
  const headingId = useId();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    panelRef.current?.focus({ preventScroll: true });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onCloseRef.current();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      previousFocusRef.current?.focus({ preventScroll: true });
    };
  }, [open]);

  if (!mounted || !open) return null;

  return createPortal(
    <div
      className={`modal on ${wide ? "wide" : ""}`.trim()}
      role="dialog"
      aria-modal="true"
      aria-labelledby={headingId}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div ref={panelRef} tabIndex={-1} className="panel outline-none">
        <div className="dh">
          <div className="flex-1">
            <b id={headingId} className="block">
              {title}
            </b>
            {subtitle ? <p className="small mt-1">{subtitle}</p> : null}
          </div>
          <IconButton flat sm onClick={onClose} aria-label={closeLabel}>
            <X size={17} weight="light" aria-hidden="true" />
          </IconButton>
        </div>
        <div>{children}</div>
        {actions ? <div className="da">{actions}</div> : null}
      </div>
    </div>,
    document.body,
  );
}
