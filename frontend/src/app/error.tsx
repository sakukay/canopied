"use client";

import Link from "next/link";
import { ArrowCounterClockwise, WarningCircle } from "@phosphor-icons/react";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import { LogoMark } from "@/components/kit/LogoMark";
import { BRAND } from "@/config/brand";

export default function GlobalErrorPage({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const { messages } = useLanguage();

  return (
    <div className="min-h-dvh bg-[var(--bg)] px-4 py-12 text-[var(--ink)]">
      <div className="mx-auto grid max-w-[620px] gap-6">
        <Link
          href="/"
          className="inline-flex items-center gap-2.5 text-[17px] font-semibold tracking-[-0.02em] no-underline"
        >
          <LogoMark />
          <span>{BRAND.appName}</span>
        </Link>

        <div className="panel grid gap-4 p-7 sm:p-9" role="alert">
          <span
            className="chip"
            style={{
              justifySelf: "start",
              background: "var(--block-bg)",
              color: "var(--block)",
            }}
          >
            <WarningCircle size={15} weight="fill" aria-hidden="true" />
            <span>{messages.errors.errorBadge}</span>
          </span>
          <h1 className="h-l">{messages.errors.errorTitle}</h1>
          <p className="lead m-0">{messages.errors.errorBody}</p>
          <div className="flex flex-wrap gap-2.5 pt-1">
            <button
              type="button"
              className="btn btn-lime"
              onClick={() => reset()}
            >
              <ArrowCounterClockwise size={17} weight="light" aria-hidden="true" />
              <span>{messages.common.retry}</span>
            </button>
            <Link className="btn btn-line" href="/">
              {messages.common.backToHome}
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
