"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ShieldCheck } from "@phosphor-icons/react";
import { BRAND } from "@/config/brand";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import { interpolate } from "@/lib/i18n";

const STORAGE_NOTICE_ACK_KEY = "cnp.storage-notice-ack";

export function StorageNoticeBanner() {
  const { messages } = useLanguage();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const acked = window.localStorage.getItem(STORAGE_NOTICE_ACK_KEY);
      if (!acked) {
        setVisible(true);
      }
    } catch {
      setVisible(true);
    }
  }, []);

  function handleAcknowledge() {
    setVisible(false);
    try {
      window.localStorage.setItem(STORAGE_NOTICE_ACK_KEY, "1");
    } catch {
      // Ignore storage failures in restricted browsing modes.
    }
  }

  if (!visible) return null;

  return (
    <aside
      aria-label={messages.storageBanner.title}
      className="pointer-events-none fixed inset-x-0 bottom-3 z-[950] flex justify-center px-3"
    >
      <div className="panel pointer-events-auto flex w-full max-w-[740px] flex-wrap items-center justify-between gap-3 border border-[var(--line)] px-4 py-3 sm:flex-nowrap">
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <span
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[var(--pass-bg)] text-[var(--pass)]"
            aria-hidden="true"
          >
            <ShieldCheck size={18} weight="fill" />
          </span>
          <div className="min-w-0 flex-1 text-[12.5px] leading-[1.45] text-[var(--ink-2)]">
            <b className="mr-1.5 font-semibold text-[var(--ink)]">
              {messages.storageBanner.title}:
            </b>
            <span>
              {interpolate(messages.storageBanner.body, {
                app: BRAND.appName,
              })}
            </span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <Link className="btn btn-line btn-sm" href="/privacy">
            {messages.storageBanner.privacyLink}
          </Link>
          <button
            type="button"
            className="btn btn-lime btn-sm"
            onClick={handleAcknowledge}
          >
            {messages.storageBanner.acceptBtn}
          </button>
        </div>
      </div>
    </aside>
  );
}

export default StorageNoticeBanner;
