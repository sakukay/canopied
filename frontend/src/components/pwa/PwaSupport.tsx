"use client";

import { useEffect, useState } from "react";
import { Download, Share, X } from "lucide-react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

const IOS_HINT_DISMISSED_KEY = "pwa_ios_hint_dismissed_v1";

function isIosSafariBrowser(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  const isIosDevice = /iPhone|iPad|iPod/i.test(ua);
  const isSafari = /Safari/i.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua);
  const isStandalone =
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return isIosDevice && isSafari && !isStandalone;
}

export function PwaServiceWorkerRegistrar() {
  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;

    if (process.env.NODE_ENV !== "production") {
      navigator.serviceWorker
        .getRegistrations()
        .then((regs) => Promise.all(regs.map((r) => r.unregister())))
        .catch(() => {
          // Non-blocking SW cleanup in local dev.
        });
      if ("caches" in window) {
        window.caches
          .keys()
          .then((keys) =>
            Promise.all(
              keys
                .filter((key) => key.startsWith("forest-check-shell-"))
                .map((key) => window.caches.delete(key)),
            ),
          )
          .catch(() => {
            // Non-blocking cache cleanup in local dev.
          });
      }
      return;
    }

    navigator.serviceWorker
      .register("/sw.js", { updateViaCache: "none" })
      .then((registration) => {
        const hostname = window.location.hostname;
        if (hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]") {
          registration.update().catch(() => {
            // Non-blocking SW update check.
          });
        }
      })
      .catch(() => {
        // Non-blocking SW registration.
      });
  }, []);

  return null;
}

export function PwaInstallButton({ label = "Install app" }: { label?: string }) {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const handleBeforeInstall = (event: Event) => {
      event.preventDefault();
      setDeferredPrompt(event as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstall);
    window.addEventListener("appinstalled", handleAppInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", handleBeforeInstall);
      window.removeEventListener("appinstalled", handleAppInstalled);
    };
  }, []);

  if (!deferredPrompt || installed) return null;

  async function handleInstallClick() {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    const choice = await deferredPrompt.userChoice;
    if (choice.outcome === "accepted") {
      setInstalled(true);
    }
    setDeferredPrompt(null);
  }

  return (
    <button
      type="button"
      onClick={handleInstallClick}
      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[6px] border border-brand bg-brand-soft px-3 text-xs font-medium text-brand transition-colors hover:bg-surface"
    >
      <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
}

export function IosInstallHint({
  hintText,
  dismissLabel = "Dismiss install tip",
}: {
  hintText: string;
  dismissLabel?: string;
}) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!isIosSafariBrowser()) return;
    try {
      const dismissed = window.localStorage.getItem(IOS_HINT_DISMISSED_KEY);
      if (!dismissed) {
        setVisible(true);
      }
    } catch {
      setVisible(true);
    }
  }, []);

  if (!visible) return null;

  function handleDismiss() {
    setVisible(false);
    try {
      window.localStorage.setItem(IOS_HINT_DISMISSED_KEY, "1");
    } catch {
      // Ignore storage failures.
    }
  }

  return (
    <div className="flex items-center justify-between gap-3 rounded-[8px] border border-border bg-surface px-3 py-2 text-xs text-ink-secondary">
      <div className="flex items-center gap-2">
        <Share className="h-4 w-4 shrink-0 text-brand" aria-hidden="true" />
        <span>{hintText}</span>
      </div>
      <button
        type="button"
        onClick={handleDismiss}
        aria-label={dismissLabel}
        className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center rounded-[6px] text-ink-muted hover:bg-surface-subtle hover:text-ink-primary"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
