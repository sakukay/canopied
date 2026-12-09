"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  CheckCircle,
  Info,
  Translate,
  WarningCircle,
} from "@phosphor-icons/react";

export type ToastIcon = "check-circle" | "info" | "warning" | "translate";

interface ToastState {
  visible: boolean;
  message: string;
  icon: ToastIcon;
}

interface ToastContextValue {
  showToast: (message: string, icon?: ToastIcon) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [mounted, setMounted] = useState(false);
  const [toast, setToast] = useState<ToastState>({
    visible: false,
    message: "",
    icon: "check-circle",
  });
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setMounted(true);
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
    };
  }, []);

  const showToast = useCallback(
    (message: string, icon: ToastIcon = "check-circle") => {
      setToast({ visible: true, message, icon });
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
      timerRef.current = setTimeout(() => {
        setToast((prev) => ({ ...prev, visible: false }));
      }, 2600);
    },
    [],
  );

  function renderIcon(icon: ToastIcon) {
    if (icon === "info") {
      return <Info size={20} weight="fill" className="toast-icon" aria-hidden="true" />;
    }
    if (icon === "warning") {
      return <WarningCircle size={20} weight="fill" className="toast-icon" aria-hidden="true" />;
    }
    if (icon === "translate") {
      return <Translate size={20} weight="fill" className="toast-icon" aria-hidden="true" />;
    }
    return <CheckCircle size={20} weight="fill" className="toast-icon" aria-hidden="true" />;
  }

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      {mounted
        ? createPortal(
            <div
              className={`toast ${toast.visible ? "on" : ""}`.trim()}
              role="status"
              aria-live="polite"
            >
              {renderIcon(toast.icon)}
              <span>{toast.message}</span>
            </div>,
            document.body,
          )
        : null}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    return {
      showToast: () => {},
    };
  }
  return ctx;
}
