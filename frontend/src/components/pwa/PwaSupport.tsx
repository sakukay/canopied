"use client";

import { useEffect, useState } from "react";
import { DownloadSimple, Export, X } from "@phosphor-icons/react";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import { IconButton } from "@/components/kit/Button";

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

export function PwaInstallButton({ label }: { label?: string }) {
  const { messages } = useLanguage();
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
      className="btn btn-lime btn-sm"
    >
      <DownloadSimple size={15} weight="regular" aria-hidden="true" />
      <span>{label || messages.pwa.installApp}</span>
    </button>
  );
}

export function IosInstallHint({
  hintText,
  dismissLabel,
}: {
  hintText?: string;
  dismissLabel?: string;
}) {
  const { messages } = useLanguage();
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
    <div className="panel flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs text-[var(--ink-2)]">
      <div className="flex items-center gap-2">
        <Export
          size={16}
          weight="light"
          className="shrink-0 text-[var(--forest-3)]"
          aria-hidden="true"
        />
        <span>{hintText || messages.pwa.iosHint}</span>
      </div>
      <IconButton
        flat
        sm
        onClick={handleDismiss}
        aria-label={dismissLabel || messages.pwa.dismissHint}
      >
        <X size={15} weight="light" aria-hidden="true" />
      </IconButton>
    </div>
  );
}
